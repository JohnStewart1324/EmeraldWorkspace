def test_scanning_an_empty_import_folder_is_not_an_error(tmp_path) -> None:
    from app.application.imports.upload_import_service import UploadImportService

    service = UploadImportService.__new__(UploadImportService)
    summary = service.scan_local_directory(str(tmp_path))

    assert summary.files_processed == 0 and summary.files == []
