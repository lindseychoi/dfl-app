"""Sends every error as JSON in the shape { "detail": ... }, which is what the Express API reads.

Flask answers errors with HTML pages by default; these handlers replace that.
"""
from flask import Flask
from pydantic import ValidationError
from werkzeug.exceptions import HTTPException


def register_error_handlers(app: Flask) -> None:
    @app.errorhandler(ValidationError)
    def validation_error(error: ValidationError):
        """A request body that doesn't match its schema: 422 with one entry per problem."""
        details = error.errors(include_url=False, include_context=False, include_input=False)
        return {"detail": details}, 422

    @app.errorhandler(HTTPException)
    def http_error(error: HTTPException):
        """400 bad JSON, 401 missing key, 404 unknown route, and so on. Redirects pass through unchanged."""
        if error.code is None or error.code < 400:
            return error
        return {"detail": error.description}, error.code

    @app.errorhandler(Exception)
    def unexpected_error(error: Exception):
        """Anything else: log it, and send a generic 500 without the internals."""
        app.logger.exception("Unhandled error")
        return {"detail": "Internal server error"}, 500
