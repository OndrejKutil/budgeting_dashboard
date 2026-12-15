"""
Past imports of every kind (bank file, screenshot, AI app): list them and undo one.

An import is one fct_import_batches row; undo deletes exactly the transactions that carry its id.
Open to every user: undoing must work even for someone whose screenshot flag was turned off since.
"""

import logging
import uuid

import fastapi
from fastapi import APIRouter, Depends, Request, status

from ..auth.auth import api_key_auth, get_current_user
from ..data.database import get_db_client
from ..helper.imports import find_batch, list_committed_batches, undo_batch
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..schemas.base import ImportBatchData
from ..schemas.responses import ImportBatchDeleteData, ImportBatchDeleteResponse, ImportBatchesResponse

logger = logging.getLogger(__name__)

router = APIRouter()

#? This router prefix is /imports


def batch_data(row: dict) -> ImportBatchData:
    return ImportBatchData(**{k: row.get(k) for k in ImportBatchData.model_fields if k in row})


def _is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True


@router.get("/", response_model=ImportBatchesResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def list_imports(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> ImportBatchesResponse:
    """The user's finished imports, newest first."""
    try:
        batches = [batch_data(row) for row in list_committed_batches(get_db_client(user["access_token"]))]
        return ImportBatchesResponse(success=True, message=f"{len(batches)} import(s)", data=batches)
    except Exception as e:
        logger.error(f"Listing imports failed: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to load past imports"
        )


@router.delete("/{batch_id}", response_model=ImportBatchDeleteResponse)
@limiter.limit(RATE_LIMITS["write"])
async def undo_import(
    request: Request,
    batch_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> ImportBatchDeleteResponse:
    """Undo one import: delete its transactions (including ones edited since), then the import."""
    try:
        if not _is_uuid(batch_id):
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Import not found.")
        client = get_db_client(user["access_token"])
        if find_batch(client, batch_id) is None:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Import not found.")

        count = undo_batch(client, batch_id)
        logger.info(f"Import undone - user_id: {user['user_id']}, batch: {batch_id}, deleted: {count}")
        return ImportBatchDeleteResponse(
            success=True,
            message=f"Removed {count} transaction(s)",
            data=ImportBatchDeleteData(transactions_deleted=count),
        )
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"Undoing import failed: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to undo the import"
        )
