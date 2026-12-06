"""Example centralized System One question definitions (DRY single source of truth).

Replace with your project's actual question module and pin its SHA-256 in your
decision contract.
"""

THRESHOLDS = {
    "is_refund_request": (0.3, 0.7),
    "names_known_product": (0.3, 0.7),
}

QUESTIONS = {
    "is_refund_request": {
        "primitive": "noul",
        "prompt": "Is the customer in `message` asking for a refund?",
        "true_criterion": "The customer explicitly asks for money back or a refund on an order.",
        "false_criterion": "The customer is asking a policy question, reporting a bug, or requesting an exchange.",
    },
    "names_known_product": {
        "primitive": "noul",
        "prompt": "Does `message` refer to one of the products listed in `catalog_items`?",
        "true_criterion": "The message identifies a specific product present in `catalog_items`.",
        "false_criterion": "The message mentions no product or only refers to items outside `catalog_items`.",
    },
    "target_product": {
        "primitive": "choice",
        "prompt": "Which product in `catalog_items` is `message` about?",
        "options": {
            "pro_router": "The message refers to the Pro Router hardware appliance.",
            "mesh_node": "The message refers to the Mesh Node extender unit.",
        },
    },
}
