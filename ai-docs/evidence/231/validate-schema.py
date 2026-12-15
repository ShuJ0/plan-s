#!/usr/bin/env python3
"""Validate generated transfer archives with the real Hindsight 1.3.2 Pydantic transfer schema."""
import json
import sys
import zipfile
from pathlib import Path

from hindsight_api.engine.transfer.schema import TransferDocument, TransferFact, TransferManifest


def main() -> int:
    root = Path(sys.argv[1])
    doc_fields = set(TransferDocument.model_fields.keys())
    fact_fields = set(TransferFact.model_fields.keys())
    results = []
    for path in sorted(root.glob("*.zip")):
        with zipfile.ZipFile(path) as zf:
            raw_manifest = json.loads(zf.read("manifest.json"))
            manifest = TransferManifest.model_validate_json(zf.read("manifest.json"))
            names = sorted(n for n in zf.namelist() if n.startswith("documents/") and n.endswith(".json"))
            documents = []
            unknown_document_fields = set()
            unknown_fact_fields = set()
            document_metadata_present = False
            fact_missing_fields = []
            for name in names:
                raw = json.loads(zf.read(name))
                unknown_document_fields.update(set(raw.keys()) - doc_fields)
                document_metadata_present = document_metadata_present or ("metadata" in raw)
                for index, raw_fact in enumerate(raw.get("facts", [])):
                    unknown_fact_fields.update(set(raw_fact.keys()) - fact_fields)
                    if not isinstance(raw_fact.get("text"), str) or not raw_fact.get("text") or not isinstance(raw_fact.get("fact_type"), str) or not raw_fact.get("fact_type"):
                        fact_missing_fields.append([raw.get("id"), index])
                documents.append(TransferDocument.model_validate_json(zf.read(name)))
            results.append({
                "archive": path.name,
                "manifest_ok": manifest.schema_version == 1 and manifest.archive_type == "documents",
                "source_bank_id": manifest.source_bank_id,
                "manifest_document_count": manifest.document_count,
                "parsed_documents": len(documents),
                "manifest_fact_count": manifest.fact_count,
                "parsed_facts": sum(len(document.facts) for document in documents),
                "unknown_document_fields": sorted(unknown_document_fields),
                "unknown_fact_fields": sorted(unknown_fact_fields),
                "document_metadata_present": document_metadata_present,
                "fact_missing_text_or_type": fact_missing_fields,
                "manifest_keys": sorted(raw_manifest.keys()),
            })
    all_ok = bool(results) and all(
        entry["manifest_ok"]
        and entry["manifest_document_count"] == entry["parsed_documents"]
        and entry["manifest_fact_count"] == entry["parsed_facts"]
        and not entry["unknown_document_fields"]
        and not entry["unknown_fact_fields"]
        and not entry["document_metadata_present"]
        and not entry["fact_missing_text_or_type"]
        for entry in results
    )
    output = {
        "schema_source": "hindsight_api 1.3.2 hindsight_api.engine.transfer.schema",
        "transfer_document_fields": sorted(doc_fields),
        "transfer_fact_fields": sorted(fact_fields),
        "archives": results,
        "all_ok": all_ok,
    }
    print(json.dumps(output, ensure_ascii=False, indent=2))
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
