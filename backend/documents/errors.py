"""Failures that survive MCP operation boundaries."""

UNAVAILABLE = "RemDo is unavailable. Try again later."


class OperationError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
