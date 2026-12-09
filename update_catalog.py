import json
import re

def parse_assembled_dims(sku_raw):
    sku = str(sku_raw).upper().strip()
    clean_sku = re.sub(r'^(AC-|DW|SC|GS|BS|SMS|SJ|CDSH)-?', '', sku).replace("KIT", "").strip()

    # 1. BASE CABINETS (B, DB, SB, FSB, BMC) -> 24" Depth, 34.5" Height
    if re.match(r'^(B\d|DB\d|SB\d|FSB\d|BMC\d)', clean_sku):
        m = re.search(r'\d+', clean_sku)
        w = float(m.group(0)) if m else 24.0
        return {"width_in": w, "depth_in": 24.0, "height_in": 34.5}

    # 2. BLIND BASE CORNER (BBC) -> 24" Depth, 34.5" Height
    if clean_sku.startswith("BBC"):
        m = re.search(r'\d+', clean_sku)
        w = float(m.group(0)) if m else 42.0
        return {"width_in": w, "depth_in": 24.0, "height_in": 34.5}

    # 3. BASE LAZY SUSAN / CORNER (BLS, SBD) -> 24" Depth, 34.5" Height
    if clean_sku.startswith("BLS") or clean_sku.startswith("SBD"):
        m = re.search(r'\d+', clean_sku)
        w = float(m.group(0)) if m else 36.0
        return {"width_in": w, "depth_in": 24.0, "height_in": 34.5}

    # 4. VANITY CABINETS (VB, VDB, VSB, VSD) -> 21" Depth, 34.5" Height[cite: 1]
    if re.match(r'^(VB|VDB|VSB|VSD)', clean_sku):
        m = re.search(r'\d+', clean_sku)
        w = float(m.group(0)) if m else 30.0
        return {"width_in": w, "depth_in": 21.0, "height_in": 34.5}

    # 5. PANTRY CABINETS (P1884 to P3696) -> 24" Depth, Height from SKU[cite: 1]
    if re.match(r'^P\d{4}', clean_sku):
        digits = re.search(r'\d{4}', clean_sku).group(0)
        w = float(digits[:2])
        h = float(digits[2:])
        return {"width_in": w, "depth_in": 24.0, "height_in": h}

    # 6. OVEN CABINETS (OC31 1/2 ...) -> 31.5" Width, 24" Depth[cite: 1]
    if "OC31" in clean_sku:
        m_h = re.search(r'(84|90|93|96)', clean_sku)
        h = float(m_h.group(0)) if m_h else 84.0
        return {"width_in": 31.5, "depth_in": 24.0, "height_in": h}

    # 7. WALL CORNER & WALL BLIND CORNER (WDC, WPC, WEC, WBC)[cite: 1]
    if re.match(r'^(WDC|WPC|WEC|WBC)', clean_sku):
        m = re.search(r'\d+', clean_sku)
        val = m.group(0) if m else "2430"
        w = float(val[:2]) if len(val) >= 4 else 24.0
        h = float(val[2:]) if len(val) >= 4 else 30.0
        d = 12.0 if clean_sku.startswith("WBC") or clean_sku.startswith("WEC") else w
        return {"width_in": w, "depth_in": d, "height_in": h}

    # 8. WALL CABINETS (W0930 to W4242 & 24" Deep Wall)[cite: 1]
    if clean_sku.startswith("W") and not clean_sku.startswith("WOES"):
        is_24_deep = clean_sku.endswith("24") or "1224" in clean_sku or "1524" in clean_sku or "1824" in clean_sku
        depth = 24.0 if is_24_deep else 12.0
        m = re.search(r'\d+', clean_sku)
        if m:
            digits = m.group(0)
            if digits.startswith("09") and len(digits) == 4:
                return {"width_in": 9.0, "depth_in": depth, "height_in": float(digits[2:])}
            elif len(digits) == 4:
                return {"width_in": float(digits[:2]), "depth_in": depth, "height_in": float(digits[2:])}
        return {"width_in": 30.0, "depth_in": depth, "height_in": 30.0}

    return None

with open("catalog.json", "r", encoding="utf-8-sig") as f:
    catalog = json.load(f)

for item in catalog:
    assembled = parse_assembled_dims(item.get("sku", ""))
    if assembled:
        item["assembled_dimensions"] = assembled

with open("catalog.json", "w", encoding="utf-8") as f:
    json.dump(catalog, f, indent=4)

print("✅ catalog.json updated with assembled_dimensions!")