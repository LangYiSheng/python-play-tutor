from collections import defaultdict

from sqlalchemy import JSON, String, case, cast, func, literal, select, type_coerce
from app.models import Material


def visible(model, instance, user):
    stmt = select(model).where(model.course_instance_id == instance, model.deleted_at.is_(None))
    if user.role != "admin":
        stmt = stmt.where(model.owner_id.is_(None) | (model.owner_id == user.id))
    return stmt


def array_rows(db, column, *, text=False):
    """Missing or non-array optional metadata in imported definitions contributes no rows."""
    if db.get_bind().dialect.name == "postgresql":
        expand = func.json_array_elements_text if text else func.json_array_elements
        valid = func.json_typeof(column) == "array"
    else:
        expand = func.json_each
        valid = func.json_type(column) == "array"
    return expand(case((valid, column), else_=literal([], JSON))).table_valued("value", joins_implicitly=True)


def source_pages_batch(db, instance, user, refs, *, allowed_material_ids=None):
    """Resolve page IDs in a single query for both explicit-material and unambiguous global lookups."""
    if not refs:
        return {}, {}
    pages = array_rows(db, Material.content["pages"])
    value = type_coerce(pages.c.value, JSON)
    page_id, page_no = cast(value["id"].as_string(), String), cast(value["page_no"].as_string(), String)
    document = Material.content["source"]["document_id"].as_string()
    lookup = (
        visible(Material, instance, user)
        .with_only_columns(Material.id, page_id.label("ref"), page_no.label("page"), ((page_id != page_no) | document.is_not(None)).label("distinct_ref"))
        .select_from(Material, pages)
        .where(page_id.in_([str(ref) for ref in refs]))
    )
    by_material = {}
    global_owners = defaultdict(list)
    for mid, ref, page, distinct_ref in db.execute(lookup):
        if not (page and page.isdecimal() and int(page) > 0):
            continue
        ref_int, page_int = int(ref), int(page)
        if allowed_material_ids is None or mid in allowed_material_ids:
            by_material.setdefault((mid, ref_int), page_int)
        if distinct_ref:
            global_owners[ref_int].append((mid, page_int))
    global_unique = {
        ref: records[0]
        for ref, records in global_owners.items()
        if len(records) == 1 and (allowed_material_ids is None or records[0][0] in allowed_material_ids)
    }
    return by_material, global_unique


def source_pages(db, instance, user, refs, *, material_id=None):
    """Imported page IDs are distinct from per-file page numbers. Never guess from a chapter."""
    if not refs:
        return {}
    pages = array_rows(db, Material.content["pages"])
    value = type_coerce(pages.c.value, JSON)
    page_id, page_no = cast(value["id"].as_string(), String), cast(value["page_no"].as_string(), String)
    document = Material.content["source"]["document_id"].as_string()
    lookup = (
        visible(Material, instance, user)
        .with_only_columns(Material.id, page_id.label("ref"), page_no.label("page"))
        .select_from(Material, pages)
        .where(page_id.in_([str(ref) for ref in refs]))
    )
    if material_id is None:
        lookup = lookup.where((page_id != page_no) | document.is_not(None))
    else:
        lookup = lookup.where(Material.id == material_id)
    owners = defaultdict(list)
    for mid, ref, page in db.execute(lookup):
        if page and page.isdecimal() and int(page) > 0:
            owners[int(ref)].append((mid, int(page)))
    return {ref: records[0] for ref, records in owners.items() if len(records) == 1}


def page_refs(values):
    return {ref for ref in values if type(ref) is int and ref > 0} if isinstance(values, list) else set()
