from backend.routers.tags import _counted


def test_tag_count_is_flattened():
    row = {"tags_id_pk": 1, "tag_name": "Trip", "fct_transaction_tags": [{"count": 22}]}
    assert _counted(row).transaction_count == 22


def test_tag_without_transactions_counts_zero():
    assert _counted({"tags_id_pk": 2, "tag_name": "New"}).transaction_count == 0
