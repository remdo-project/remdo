"""Print what the migration's exporter gives `states`, editor states in base64 by document ID."""

import base64
import json

from workspaces.editor_import import ImportFailed, exported

try:
    states = {id_: base64.b64decode(state) for id_, state in states.items()}  # noqa: F821
    print(json.dumps({"trees": exported(states)}))
except ImportFailed as error:
    print(json.dumps({"error": str(error)}))
