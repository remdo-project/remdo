"""Print the trees the migration exports from `states`, editor states in base64 by document ID,
after checking their text reads back."""

import base64
import json

from workspaces.editor_import import ImportFailed, _text, exported

try:
    states = {id_: base64.b64decode(state) for id_, state in states.items()}  # noqa: F821
    trees = exported(states)
    for id_, tree in trees.items():
        _text(id_, tree)
    print(json.dumps({"trees": trees}))
except ImportFailed as error:
    print(json.dumps({"error": str(error)}))
