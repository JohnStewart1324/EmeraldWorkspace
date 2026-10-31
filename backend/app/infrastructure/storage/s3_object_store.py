class S3ObjectStore:
    """Private S3 bucket for durable per-user import files."""

    def __init__(self, bucket: str, region: str, prefix: str = "") -> None:
        try:
            import boto3
        except ImportError as exc:
            raise RuntimeError(
                "boto3 is required for S3 import storage. "
                "Install backend dependencies with S3 support."
            ) from exc
        self._bucket = bucket
        self._prefix = prefix.strip("/")
        self._client = boto3.client("s3", region_name=region)

    def _key(self, key: str) -> str:
        safe = key.replace("\\", "/").lstrip("/")
        if ".." in safe.split("/"):
            raise ValueError("Invalid storage key.")
        return f"{self._prefix}/{safe}" if self._prefix else safe

    def put(self, key: str, content: bytes, content_type: str | None = None) -> None:
        extra = {"ContentType": content_type} if content_type else {}
        self._client.put_object(Bucket=self._bucket, Key=self._key(key), Body=content, **extra)

    def get(self, key: str) -> bytes:
        response = self._client.get_object(Bucket=self._bucket, Key=self._key(key))
        return response["Body"].read()

    def exists(self, key: str) -> bool:
        from botocore.exceptions import ClientError

        try:
            self._client.head_object(Bucket=self._bucket, Key=self._key(key))
            return True
        except ClientError:
            return False

    def delete(self, key: str) -> None:
        self._client.delete_object(Bucket=self._bucket, Key=self._key(key))

    def presigned_get_url(self, key: str, expires_in: int, filename: str) -> str:
        """Return a short-lived download URL for one private object."""
        import urllib.parse

        return self._client.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": self._bucket,
                "Key": self._key(key),
                "ResponseContentDisposition": (
                    f'attachment; filename="{urllib.parse.quote(filename)}"'
                ),
                "ResponseContentType": "application/zip",
            },
            ExpiresIn=expires_in,
        )
