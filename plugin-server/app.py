import os

from server.app_factory import create_app


app = create_app()


if __name__ == "__main__":
    app.run(
        host="0.0.0.0",
        port=int(os.getenv("PORT", "60000")),
        debug=os.getenv("DEBUG", "0") == "1",
    )
