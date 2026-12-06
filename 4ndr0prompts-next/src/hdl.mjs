import { assert, clone, isRecord, textOf } from './util.mjs';
import { effectiveWorkspace } from './model.mjs';

function pointerGet(root, pointer) {
  if (!pointer.startsWith('#/')) throw new Error(`Unsupported schema reference: ${pointer}`);
  return pointer.slice(2).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~')).reduce((value, key) => value?.[key], root);
}

function matchesType(value, type) {
  switch (type) {
    case 'object': return isRecord(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'boolean': return typeof value === 'boolean';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return Number.isInteger(value);
    case 'null': return value === null;
    default: return true;
  }
}

export function validateJsonSchema(value, schema, rootSchema = schema, path = '$') {
  const errors = [];
  if (!isRecord(schema)) return [`${path}: schema declaration is not an object.`];
  if (schema.$ref) {
    const ref = pointerGet(rootSchema, schema.$ref);
    if (!ref) return [`${path}: unresolved schema reference ${schema.$ref}.`];
    return validateJsonSchema(value, ref, rootSchema, path);
  }
  if (schema.oneOf) {
    const valid = schema.oneOf.map(option => validateJsonSchema(value, option, rootSchema, path)).filter(list => list.length === 0).length;
    if (valid !== 1) errors.push(`${path}: expected exactly one matching oneOf branch; matched ${valid}.`);
  }
  if (schema.anyOf) {
    const valid = schema.anyOf.some(option => validateJsonSchema(value, option, rootSchema, path).length === 0);
    if (!valid) errors.push(`${path}: no anyOf branch matched.`);
  }
  if (schema.type && !matchesType(value, schema.type)) {
    errors.push(`${path}: expected ${schema.type}, received ${Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value}.`);
    return errors;
  }
  if (schema.enum && !schema.enum.some(candidate => JSON.stringify(candidate) === JSON.stringify(value))) errors.push(`${path}: value is not in the permitted enum.`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path}: minimum string length is ${schema.minLength}.`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path}: maximum string length is ${schema.maxLength}.`);
    if (schema.pattern && !(new RegExp(schema.pattern)).test(value)) errors.push(`${path}: string does not match required pattern.`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path}: minimum array length is ${schema.minItems}.`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path}: maximum array length is ${schema.maxItems}.`);
    if (schema.items) value.forEach((item, index) => errors.push(...validateJsonSchema(item, schema.items, rootSchema, `${path}[${index}]`)));
  }
  if (isRecord(value)) {
    for (const required of schema.required || []) if (!Object.hasOwn(value, required)) errors.push(`${path}.${required}: required property is missing.`);
    for (const [key, child] of Object.entries(value)) {
      const childSchema = schema.properties?.[key];
      if (childSchema) errors.push(...validateJsonSchema(child, childSchema, rootSchema, `${path}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${key}: additional property is not permitted.`);
      else if (isRecord(schema.additionalProperties)) errors.push(...validateJsonSchema(child, schema.additionalProperties, rootSchema, `${path}.${key}`));
    }
  }
  return errors;
}

export function assertHdlV8(document, store) {
  const errors = validateJsonSchema(document, store.registries.HDL_V8_JSON_SCHEMA);
  if (errors.length) {
    const error = new Error(`Canonical HDL v8 validation failed (${errors.length}): ${errors.slice(0, 8).join(' | ')}`);
    error.validationErrors = errors;
    throw error;
  }
  return { valid: true, blocks: store.registries.HDL_V8_JSON_SCHEMA.required.length, schemaId: store.registries.HDL_V8_JSON_SCHEMA.$id };
}

export function serializeHdlV8(document, store) {
  assertHdlV8(document, store);
  const lines = ['// 4ndr0prompts — canonical HDL v8', `// Schema: ${store.registries.HDL_V8_JSON_SCHEMA.$id}`];
  for (const block of store.registries.HDL_V8_JSON_SCHEMA.required) {
    lines.push('', `${block}:`);
    for (const [key, value] of Object.entries(document[block])) lines.push(`  ${key}: ${JSON.stringify(value)};`);
  }
  return lines.join('\n');
}

export function parseHdlText(input) {
  const raw = String(input ?? '').trim();
  assert(raw, 'HDL input is empty.');
  if (raw.startsWith('{') || raw.startsWith('[')) {
    const value = JSON.parse(raw);
    assert(isRecord(value), 'HDL JSON root must be an object.');
    return { document: value, sourceFormat: 'json', raw };
  }
  const document = {};
  let currentBlock = null;
  for (const [index, sourceLine] of raw.split(/\r?\n/).entries()) {
    const line = sourceLine.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) continue;
    const header = line.match(/^(![A-Z][A-Z0-9_]*)(?::|\s*\{)?$/);
    if (header) {
      currentBlock = header[1];
      if (!isRecord(document[currentBlock])) document[currentBlock] = {};
      continue;
    }
    if (line === '}') { currentBlock = null; continue; }
    if (!currentBlock) throw new Error(`HDL line ${index + 1}: value appears outside a tagged block.`);
    const pair = line.replace(/;$/, '').match(/^([A-Z0-9_ /()-]+):\s*(.*)$/i);
    if (!pair) throw new Error(`HDL line ${index + 1}: expected KEY: value.`);
    const key = pair[1].trim();
    const encoded = pair[2].trim();
    let value;
    try { value = JSON.parse(encoded); }
    catch { value = encoded.replace(/^"|"$/g, ''); }
    document[currentBlock][key] = value;
  }
  return { document, sourceFormat: 'tagged-text', raw };
}

/** Parse canonical HDL into a source-span AST suitable for tree navigation and cursor telemetry. */
export function parseHdlAst(input) {
  const parsed = parseHdlText(input);
  const raw = parsed.raw;
  const lines = raw.split(/\r?\n/);
  const tokens = [];
  const blocks = [];
  let offset = 0;
  let active = null;
  for (let index = 0; index < lines.length; index++) {
    const sourceLine = lines[index];
    const trimmed = sourceLine.trim();
    const leading = sourceLine.length - sourceLine.trimStart().length;
    const startOffset = offset + leading;
    const endOffset = offset + sourceLine.length;
    if (!trimmed) { offset += sourceLine.length + 1; continue; }
    if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
      tokens.push({ type:'comment', text:trimmed, line:index + 1, column:leading + 1, startOffset, endOffset });
      offset += sourceLine.length + 1;
      continue;
    }
    const header = trimmed.match(/^(![A-Z][A-Z0-9_]*)(?::|\s*\{)?$/);
    if (header) {
      if (active) active.endOffset = Math.max(active.startOffset, offset - 1);
      active = { name:header[1], line:index + 1, column:leading + 1, startOffset, endOffset:raw.length, parameters:[] };
      blocks.push(active);
      tokens.push({ type:'block', name:active.name, text:trimmed, line:index + 1, column:leading + 1, startOffset, endOffset });
      offset += sourceLine.length + 1;
      continue;
    }
    if (trimmed === '}') {
      if (active) active.endOffset = endOffset;
      tokens.push({ type:'close', text:trimmed, block:active?.name || null, line:index + 1, column:leading + 1, startOffset, endOffset });
      active = null;
      offset += sourceLine.length + 1;
      continue;
    }
    const pair = trimmed.replace(/;$/, '').match(/^([A-Z0-9_ /()-]+):\s*(.*)$/i);
    if (pair && active) {
      const key = pair[1].trim();
      const value = parsed.document[active.name]?.[key];
      const token = { type:'parameter', block:active.name, key, value:clone(value), text:trimmed, line:index + 1, column:leading + 1, startOffset, endOffset };
      tokens.push(token);
      active.parameters.push(token);
    } else {
      tokens.push({ type:'unknown', block:active?.name || null, text:trimmed, line:index + 1, column:leading + 1, startOffset, endOffset });
    }
    offset += sourceLine.length + 1;
  }
  if (active) active.endOffset = raw.length;
  if (parsed.sourceFormat === 'json') {
    blocks.length = 0; tokens.length = 0;
    const keyPattern = /"(![A-Z][A-Z0-9_]*)"\s*:/g;
    const matches = [...raw.matchAll(keyPattern)];
    matches.forEach((match, index) => {
      const name = match[1];
      const line = raw.slice(0, match.index).split(/\r?\n/).length;
      const lineStart = raw.lastIndexOf('\n', match.index - 1) + 1;
      const block = { name, line, column:match.index - lineStart + 1, startOffset:match.index, endOffset:matches[index + 1]?.index ?? raw.length, parameters:[] };
      const next = matches[index + 1];
      if (next) block.endOffset = next.index;
      const objectStart = raw.indexOf('{', match.index + match[0].length);
      if (objectStart >= 0 && objectStart < block.endOffset) {
        let depth = 1, inString = false, escaped = false, objectEnd = objectStart + 1;
        for (; objectEnd < block.endOffset && depth > 0; objectEnd++) {
          const char = raw[objectEnd];
          if (inString) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === '"') inString = false;
          } else if (char === '"') inString = true;
          else if (char === '{') depth++;
          else if (char === '}') depth--;
        }
        const contentEnd = depth === 0 ? objectEnd - 1 : block.endOffset;
        let cursor = objectStart + 1;
        while (cursor < contentEnd) {
          while (cursor < contentEnd && /[\s,]/.test(raw[cursor])) cursor++;
          if (raw[cursor] !== '"') { cursor++; continue; }
          const keyStart = cursor++;
          let keyEscaped = false;
          while (cursor < contentEnd) {
            const char = raw[cursor++];
            if (keyEscaped) keyEscaped = false;
            else if (char === '\\') keyEscaped = true;
            else if (char === '"') break;
          }
          const keyEnd = cursor;
          while (cursor < contentEnd && /\s/.test(raw[cursor])) cursor++;
          if (raw[cursor] !== ':') continue;
          cursor++;
          while (cursor < contentEnd && /\s/.test(raw[cursor])) cursor++;
          const valueStart = cursor;
          let nested = 0, valueString = false, valueEscaped = false;
          while (cursor < contentEnd) {
            const char = raw[cursor];
            if (valueString) {
              if (valueEscaped) valueEscaped = false;
              else if (char === '\\') valueEscaped = true;
              else if (char === '"') valueString = false;
            } else if (char === '"') valueString = true;
            else if (char === '{' || char === '[') nested++;
            else if (char === '}' || char === ']') { if (nested === 0) break; nested--; }
            else if (char === ',' && nested === 0) break;
            cursor++;
          }
          const key = JSON.parse(raw.slice(keyStart, keyEnd));
          const keyLine = raw.slice(0, keyStart).split(/\r?\n/).length;
          const keyColumn = keyStart - (raw.lastIndexOf('\n', keyStart - 1) + 1) + 1;
          const token = { type:'parameter', block:name, key, value:clone(parsed.document[name]?.[key]), line:keyLine, column:keyColumn, startOffset:keyStart, endOffset:cursor, text:raw.slice(keyStart,cursor) };
          block.parameters.push(token);
          tokens.push(token);
          if (raw[cursor] === ',') cursor++;
        }
      }
      blocks.push(block);
      tokens.push({ type:'block', name, text:name, line, column:block.column, startOffset:block.startOffset, endOffset:match.index + match[0].length });
    });
    // Keep the source order for block and parameter navigation after JSON formatting.
    tokens.sort((a, b) => a.startOffset - b.startOffset);
    if (!blocks.length) Object.keys(parsed.document).filter(key => key.startsWith('!')).forEach(name => blocks.push({ name, line:1, column:1, startOffset:0, endOffset:raw.length, parameters:[] }));
  }
  return { type:'Document', mode:'hdl', sourceFormat:parsed.sourceFormat, raw, document:parsed.document, tokens, blocks };
}

export function cursorAtHdlAst(ast, offset) {
  const position = Math.max(0, Math.min(String(ast?.raw || '').length, Number(offset) || 0));
  const token = (ast?.tokens || []).find(item => item.startOffset <= position && position <= item.endOffset)
    || [...(ast?.tokens || [])].reverse().find(item => item.startOffset <= position)
    || null;
  const block = token?.type === 'block' ? token.name : token?.block || (ast?.blocks || []).filter(item => item.startOffset <= position).at(-1)?.name || 'ROOT';
  const before = String(ast?.raw || '').slice(0, position);
  const parts = before.split(/\r?\n/);
  return { offset:position, line:parts.length, column:parts.at(-1).length + 1, block, token, tokenCount:(ast?.tokens || []).length };
}

export function pruneHdlDocument(document) {
  const clean = value => {
    if (Array.isArray(value)) return value.map(clean).filter(item => item !== undefined);
    if (isRecord(value)) {
      const result = {};
      for (const [key, child] of Object.entries(value)) {
        if (child === undefined || child === null || child === '') continue;
        const cleaned = clean(child);
        if (cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) && !Object.keys(cleaned).length) continue;
        result[key] = cleaned;
      }
      return result;
    }
    return value;
  };
  return clean(document);
}

export function formatHdlJson(document) {
  return JSON.stringify(document, null, 2);
}

function safeString(value, fallback) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (Array.isArray(value) && value.length) return value.map(String).join('; ');
  if (isRecord(value)) return JSON.stringify(value);
  return fallback;
}

function selectedText(store, workspace, axis) {
  const id = workspace.composition.selections?.[axis]?.recordId;
  const item = id ? store.getItem(axis, id) : null;
  const override = workspace.composition.overrides?.[axis];
  return String(override || textOf(item)).trim();
}

function arrayString(value, fallback) {
  if (Array.isArray(value) && value.every(x => typeof x === 'string' && x.trim())) return clone(value);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return clone(fallback);
}

export class PromptCompiler {
  constructor(store) { this.store = store; }

  resolveAxisText(workspace, axis) { return selectedText(this.store, workspace, axis); }

  buildHdlV8(workspace) {
    workspace = effectiveWorkspace(workspace);
    const doc = clone(this.store.base.hdlDefault);
    const reference = doc['!INIT_MEM_LOCK'];
    const project = workspace.project;
    const subjectType = project.subjectType || 'person';
    if (project.subjectAnchor) reference.SYSTEM_REFERENCE_INPUT = project.subjectAnchor;
    if (subjectType === 'product') reference.BIOMETRIC_LOCK = false;
    reference.IDENTITY_DRIFT_CONTROL = reference.IDENTITY_DRIFT_CONTROL || 'HIGH';
    reference['STRUCTURAL_NON-DEVIATION'] = reference['STRUCTURAL_NON-DEVIATION'] || 'HIGH';
    if (subjectType === 'product') {
      reference.UNALTERABLE = [...new Set([...(reference.UNALTERABLE || []), 'PRODUCT_GEOMETRY', 'PRODUCT_MARKINGS', 'PRODUCT_MATERIAL_DETAILS'])];
    }

    const technical = workspace.composition.technical || {};
    const photometry = doc['!EXEC_PHOTOMETRY'];
    // Preserve the source preset's full metadata alongside its canonical HDL projection.
    if (isRecord(technical.photometry)) photometry.PRESET_PHOTOMETRY_PROFILE = clone(technical.photometry);
    const camera = this.resolveAxisText(workspace, 'camera');
    const lighting = this.resolveAxisText(workspace, 'lighting');
    const finish = this.resolveAxisText(workspace, 'finish');
    const palette = this.resolveAxisText(workspace, 'palette');
    const setting = this.resolveAxisText(workspace, 'setting');
    const shotScale = this.resolveAxisText(workspace, 'shotScale');
    const composition = this.resolveAxisText(workspace, 'composition');
    if (finish) photometry.STYLE_OF = arrayString(finish, photometry.STYLE_OF);
    if (project.aspectRatio) photometry['ASPECT-RATIO'] = project.aspectRatio;
    if (shotScale) photometry['SHOT-TYPE'] = shotScale;
    if (camera) {
      photometry.CAMERA_PERSPECTIVE = camera;
      photometry.OPTICAL_HARDWARE = camera;
      const aperture = camera.match(/(?:f\/|T)(\d+(?:\.\d+)?)/i)?.[0];
      if (aperture) photometry.APERTURE_SETTING = aperture;
    }
    if (composition) photometry.FRAMING = composition;
    if (lighting) {
      photometry.KEY_LIGHT_CHARACTER = lighting;
      photometry.FILL_LIGHT_CHARACTER = photometry.FILL_LIGHT_CHARACTER || lighting;
    }

    const environment = doc['!EXEC_ENVIRONMENT'];
    if (isRecord(technical.spatial)) environment.PRESET_SPATIAL_PROFILE = clone(technical.spatial);
    if (setting) environment.LOCATION = setting;
    if (palette) environment.COLOR_PALETTE = palette;
    if (composition) environment.COMPOSITION_DEPTH.MIDGROUND = composition;

    const dermal = doc['!EXEC_BIO_DERMAL_MAPPING'];
    const direction = this.resolveAxisText(workspace, 'direction');
    if (direction) dermal.POSE_AND_ACTION_DIRECTION = direction;
    if (project.subjectDescription) dermal.SUBJECT_DESCRIPTION = project.subjectDescription;

    const material = doc['!EXEC_MATERIAL_PHYSICS'];
    if (isRecord(technical.materialPhysics)) material.PRESET_MATERIAL_PHYSICS = clone(technical.materialPhysics);
    const materialText = this.resolveAxisText(workspace, 'material');
    const gearText = this.resolveAxisText(workspace, 'gear');
    if (project.wardrobeAnchor) material.WARDROBE_SPECIFICATION = project.wardrobeAnchor;
    if (materialText) material.TEXTILE_SURFACE_SHEEN = materialText;
    if (gearText) material.PRODUCTION_GEAR = gearText;
    const techMaterial = workspace.composition.technical.materialPhysics || {};
    for (const [dest, source] of [['OPACITY', 'opacityLogic'], ['TEXTILE_SURFACE_SHEEN', 'sheenLogic']]) {
      if (techMaterial[source] !== undefined) material[dest] = safeString(techMaterial[source], material[dest]);
    }
    if (isRecord(techMaterial.drape)) material.DRAPE_AND_TENSION_LOGIC = { ...material.DRAPE_AND_TENSION_LOGIC, ...clone(techMaterial.drape) };

    const matrix = doc['!EXEC_COMPOSITION_MATRIX'];
    if (isRecord(technical.compositionMatrix)) matrix.PRESET_COMPOSITION_MATRIX = clone(technical.compositionMatrix);
    const composite = workspace.production.composites.find(item => item.id === workspace.production.activeCompositeId) || null;
    if (composite) {
      matrix.LAYOUT = composite.layoutLabel || composite.layout;
      composite.panels.slice(0, 9).forEach((panel, index) => { matrix[`PANEL ${index + 1}`] = panel.instruction || panel.prompt || `Panel ${index + 1}`; });
    } else if (workspace.composition.technical.compositionMatrix?.layout) {
      matrix.LAYOUT = workspace.composition.technical.compositionMatrix.layout;
    } else if (composition) {
      matrix.LAYOUT = 'SINGLE_FRAME';
      matrix['PANEL 1'] = composition;
    }

    const biomapping = doc['!EXEC_BIO_DERMAL_MAPPING'];
    if (isRecord(technical.textRecon)) biomapping.PRESET_TEXT_RECON = clone(technical.textRecon);

    const validation = doc['!INIT_VALIDATION'].REQUIRED_CHECKS;
    const extraNegative = workspace.composition.constraints.filter(c => c?.kind === 'negative' && c.value).map(c => String(c.value));
    validation.GLOBAL_NEGATIVE_BIAS = [...new Set([...(validation.GLOBAL_NEGATIVE_BIAS || []), ...extraNegative])];
    const modifierText = [
      ...workspace.composition.modifiers.map(id => this.store.base.modifiers.find(item => item.id === id)?.text).filter(Boolean),
      workspace.composition.modifierText
    ].filter(Boolean).join('; ');
    if (modifierText) validation.PRODUCTION_MODIFIERS = modifierText;

    // Validate against the source-authoritative schema; never weaken it to accept output.
    return doc;
  }

  compileNatural(workspace) {
    const project = workspace.project;
    const sections = [];
    const subject = [project.subjectAnchor || 'Primary reference subject', project.subjectDescription, project.wardrobeAnchor ? `wardrobe continuity: ${project.wardrobeAnchor}` : ''].filter(Boolean).join(', ');
    sections.push(`Subject and continuity: ${subject}.`);
    for (const [axis, text] of Object.entries(this.store.base.catalogs).map(([axis]) => [axis, this.resolveAxisText(workspace, axis)])) {
      if (text) sections.push(`${axis}: ${text}.`);
    }
    const refract = workspace.composition.refract;
    if (refract?.archetypeKey) {
      const archetype = this.store.refract.archetypes[refract.archetypeKey];
      if (archetype) sections.push(`Aesthetic direction: ${archetype.title || archetype.name || refract.archetypeKey}.`);
    }
    if (refract?.movementKey) {
      const movement = this.store.refract.movementRecipes[refract.movementKey];
      if (movement) sections.push(`Movement: ${textOf(movement) || JSON.stringify(movement)}.`);
    }
    for (const composite of workspace.production.composites.filter(item => item.status !== 'archived')) {
      sections.push(`Composite ${composite.layout}: ${composite.panels.map((panel, i) => `panel ${i + 1} — ${panel.instruction || panel.prompt}`).join('; ')}.`);
    }
    if (workspace.composition.modifierText) sections.push(`Production notes: ${workspace.composition.modifierText}.`);
    sections.push(`Aspect ratio: ${project.aspectRatio}.`);
    return sections.join('\n\n');
  }

  compileFlow(workspace) {
    const p = workspace.project;
    const technical = workspace.composition.technical;
    const flow = {
      format: '4ndr0prompts.flow-manifest', version: 1,
      project: { id: p.id, name: p.name, subjectAnchor: p.subjectAnchor, wardrobeAnchor: p.wardrobeAnchor, aspectRatio: p.aspectRatio },
      ingredients: { subject: p.subjectDescription, subjectType: p.subjectType, wardrobe: p.wardrobeAnchor },
      scene: { setting: this.resolveAxisText(workspace, 'setting'), staging: this.resolveAxisText(workspace, 'direction'), palette: this.resolveAxisText(workspace, 'palette') },
      camera: { cameraRig: this.resolveAxisText(workspace, 'camera'), framing: this.resolveAxisText(workspace, 'shotScale'), composition: this.resolveAxisText(workspace, 'composition') },
      illumination: { design: this.resolveAxisText(workspace, 'lighting'), photometry: clone(technical.photometry) },
      surface: { material: this.resolveAxisText(workspace, 'material'), productionGear: this.resolveAxisText(workspace, 'gear'), finish: this.resolveAxisText(workspace, 'finish'), materialPhysics: clone(technical.materialPhysics) },
      motion: clone(workspace.composition.refract),
      continuity: clone(p.continuityLocks),
      constraints: clone(workspace.composition.constraints),
      campaign: clone(workspace.production.campaigns),
      composites: clone(workspace.production.composites),
      notes: workspace.composition.modifierText
    };
    return flow;
  }

  compileRefract(workspace) {
    const refract = workspace.composition.refract || {};
    const archetype = this.store.refract.archetypes?.[refract.archetypeKey];
    const master = this.store.refract.masterPrompts?.[refract.masterPromptKey];
    const movement = this.store.refract.movementRecipes?.[refract.movementKey];
    const base = typeof master === 'string' ? master : textOf(master);
    const segments = [
      base,
      archetype?.title || archetype?.name,
      workspace.project.subjectAnchor,
      workspace.project.wardrobeAnchor,
      this.resolveAxisText(workspace, 'setting'),
      this.resolveAxisText(workspace, 'lighting'),
      this.resolveAxisText(workspace, 'camera'),
      textOf(movement),
      `Aspect ratio ${workspace.project.aspectRatio}`
    ].filter(Boolean);
    return segments.join('\n\n');
  }

  compileMarkdown(workspace) {
    const natural = this.compileNatural(workspace);
    const preset = workspace.provenance.activePreset;
    return [
      `# ${workspace.project.name || 'Prompt composition'}`,
      `**Project ID:** ${workspace.project.id}`,
      `**Profile:** ${workspace.activeProfileId}`,
      preset ? `**Preset:** ${preset.title} (${preset.presetId})` : '',
      '', '## Compiled prompt', natural,
      '', '## Composition selections',
      ...Object.entries(workspace.composition.selections).map(([axis, selection]) => `- **${axis}:** ${selection.recordId || 'not selected'}`),
      '', '## Invariants',
      ...Object.entries(workspace.project.continuityLocks || {}).map(([key, value]) => `- ${key}: ${value ? 'locked' : 'editable'}`),
      '', '## Production notes', workspace.composition.modifierText || 'None'
    ].filter(Boolean).join('\n');
  }

  compile(workspace, format = workspace.output.format) {
    if (format !== 'workspace-json') workspace = effectiveWorkspace(workspace);
    switch (format) {
      case 'natural': return this.compileNatural(workspace);
      case 'flow': return this.compileFlow(workspace);
      case 'hdl-json': return this.buildHdlV8(workspace);
      case 'hdl-text': return serializeHdlV8(this.buildHdlV8(workspace), this.store);
      case 'refract': return this.compileRefract(workspace);
      case 'markdown': return this.compileMarkdown(workspace);
      case 'workspace-json': return clone(workspace);
      default: throw new Error(`Unsupported output format: ${format}`);
    }
  }

  validateOutput(workspace) {
    return assertHdlV8(this.buildHdlV8(workspace), this.store);
  }
}
