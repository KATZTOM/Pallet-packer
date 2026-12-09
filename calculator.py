import sys
import json
import os
import re

class Gravity3DPacker:
    def __init__(self):
        # PERMANENT SPEC DEFINITIONS: 0.0 in overhang, strict weight caps
        self.std_spec = {"name": "Standard Pallet", "L": 48.0, "W": 40.0, "max_H": 70.0, "max_W": 1600.0, "overhang_L": 0.0, "overhang_W": 0.0}
        self.long_spec = {"name": "Long Pallet", "L": 96.0, "W": 40.0, "max_H": 70.0, "max_W": 1900.0, "overhang_L": 0.0, "overhang_W": 0.0}

    def intersect(self, b1, b2):
        return not (b1['x'] + b1['dx'] <= b2['x'] or b2['x'] + b2['dx'] <= b1['x'] or
                    b1['y'] + b1['dy'] <= b2['y'] or b2['y'] + b2['dy'] <= b1['y'] or
                    b1['z'] + b1['dz'] <= b2['z'] or b2['z'] + b2['dz'] <= b1['z'])

    def try_pack_box(self, pallet, box, custom_max_h):
        spec = pallet["spec"]
        if pallet["current_weight"] + box["weight"] > spec["max_W"]:
            return False

        allowed_W = spec["W"] + spec.get("overhang_W", 0.0)
        allowed_L = spec["L"] + spec.get("overhang_L", 0.0)
        sku = box["sku"]
        
        dims = [box["L"], box["W"], box["H"]]
        dims.sort(reverse=True)

        if box["cat"] == "panel":
            max_z = max([pb['z'] + pb['dz'] for pb in pallet["packed_boxes"]], default=0.0)
            if max_z + dims[2] <= custom_max_h and dims[0] <= allowed_L and dims[1] <= allowed_W:
                pallet["packed_boxes"].append({
                    "sku": sku, "x": 0.0, "y": 0.0, "z": max_z,
                    "dx": dims[0], "dy": dims[1], "dz": dims[2],
                    "orig_L": box["orig_L"], "orig_W": box["orig_W"], "orig_H": box["orig_H"], 
                    "unit_weight": box["unit_weight"], "dim_source": box["dim_source"], "wt_source": box["wt_source"]
                })
                pallet["current_weight"] += box["weight"]
                return True
            return False

        unique_candidates = set([(0.0, 0.0, 0.0)])
        for b in pallet["packed_boxes"]:
            unique_candidates.add((b['x'] + b['dx'], b['y'], b['z']))
            unique_candidates.add((b['x'], b['y'] + b['dy'], b['z']))
            unique_candidates.add((b['x'], b['y'], b['z'] + b['dz']))
            unique_candidates.add((b['x'] + b['dx'], b['y'], 0.0))
            unique_candidates.add((b['x'], b['y'] + b['dy'], 0.0))

        candidates = list(unique_candidates)
        orientations = [
            (dims[0], dims[1], dims[2]), (dims[1], dims[0], dims[2]),
            (dims[0], dims[2], dims[1]), (dims[1], dims[2], dims[0]),
            (dims[2], dims[0], dims[1]), (dims[2], dims[1], dims[0])
        ]

        valid_placements = []
        current_global_max_h = max([pb['z'] + pb['dz'] for pb in pallet["packed_boxes"]], default=0.0)

        for x, y, z in candidates:
            if x < 0.0 or y < 0.0 or z < 0.0: continue

            for dx, dy, dz in orientations:
                if x + dx > allowed_L + 0.001 or y + dy > allowed_W + 0.001 or z + dz > custom_max_h:
                    continue

                test_box = {'x': x, 'y': y, 'z': z, 'dx': dx, 'dy': dy, 'dz': dz}
                if any(self.intersect(test_box, pb) for pb in pallet["packed_boxes"]):
                    continue

                if z > 0:
                    box_base_area = dx * dy
                    supported_area = 0.0
                    for pb in pallet["packed_boxes"]:
                        if abs((pb['z'] + pb['dz']) - z) < 0.01:
                            x_overlap = max(0.0, min(x + dx, pb['x'] + pb['dx']) - max(x, pb['x']))
                            y_overlap = max(0.0, min(y + dy, pb['y'] + pb['dy']) - max(y, pb['y']))
                            if x_overlap > 0.0 and y_overlap > 0.0:
                                supported_area += (x_overlap * y_overlap)
                    if (supported_area / box_base_area) < 0.35:
                        continue

                potential_global_max_h = max(current_global_max_h, z + dz)
                alignment_bonus = 0
                if abs(x - 0.0) < 0.01 or abs((x + dx) - allowed_L) < 0.01:
                    alignment_bonus += 250000
                if abs(y - 0.0) < 0.01 or abs((y + dy) - allowed_W) < 0.01:
                    alignment_bonus += 250000

                for pb in pallet["packed_boxes"]:
                    if abs((pb['z'] + pb['dz']) - z) < 0.01:
                        x_overlap = max(0.0, min(x + dx, pb['x'] + pb['dx']) - max(x, pb['x']))
                        y_overlap = max(0.0, min(y + dy, pb['y'] + pb['dy']) - max(y, pb['y']))
                        if x_overlap > 0 and y_overlap > 0:
                            if abs(x - pb['x']) < 0.01 or abs((x + dx) - (pb['x'] + pb['dx'])) < 0.01:
                                alignment_bonus += 150000
                            if abs(y - pb['y']) < 0.01 or abs((y + dy) - (pb['y'] + pb['dy'])) < 0.01:
                                alignment_bonus += 150000
                                
                sort_tuple = (potential_global_max_h, z + dz, z, -alignment_bonus, y, x)
                valid_placements.append((sort_tuple, x, y, z, dx, dy, dz))

        if valid_placements:
            valid_placements.sort(key=lambda item: item[0])
            _, x, y, z, dx, dy, dz = valid_placements[0]
            pallet["packed_boxes"].append({
                "sku": sku, "x": x, "y": y, "z": z, "dx": dx, "dy": dy, "dz": dz,
                "orig_L": box["orig_L"], "orig_W": box["orig_W"], "orig_H": box["orig_H"], 
                "unit_weight": box["unit_weight"], "dim_source": box["dim_source"], "wt_source": box["wt_source"]
            })
            pallet["current_weight"] += box["weight"]
            return True
        return False

    def execute_packing(self, items):
        unit_boxes = []

        for item in items:
            L, W, H = float(item["depth_in"]), float(item["width_in"]), float(item["height_in"])
            weight = float(item["weight_lbs"])
            qty = int(item["qty"])

            cat = "cabinet"
            if max(L, W, H) >= 90.0 and min(L, W, H) < 3.0: cat = "panel"
            elif max(L, W, H) >= 90.0 and min(L, W, H) < 10.0: cat = "long_acc"
            elif max(L, W, H) < 15.0: cat = "small_acc"
            elif "CONSOLIDATED" in item["sku"] or "SLIDE" in item["sku"]: cat = "small_acc"

            for _ in range(qty):
                unit_boxes.append({
                    "sku": item["sku"], "L": L, "W": W, "H": H, "weight": weight, "cat": cat,
                    "orig_L": item["orig_L"], "orig_W": item["orig_W"], "orig_H": item["orig_H"], 
                    "unit_weight": item["unit_weight"], "dim_source": item["dim_source"], "wt_source": item["wt_source"]
                })

        long_boxes = []
        std_boxes = []

        # STRICT LONG ITEM DETECTION
        for b in unit_boxes:
            sku_str = str(b["sku"]).upper()
            is_long_dim = max(b["L"], b["W"], b["H"]) > 48.0
            is_long_sku = bool(re.search(r'(96|P3096|F696|F396|-B$|B$)', sku_str)) and any(p in sku_str for p in ["P18", "P24", "P30", "P36", "OC", "F3", "F6"])
            
            if is_long_dim or is_long_sku:
                long_boxes.append(b)
            else:
                std_boxes.append(b)

        long_boxes.sort(key=lambda x: -max(x["L"], x["W"], x["H"]))
        std_boxes.sort(key=lambda x: (
            0 if (x["L"] * x["W"] >= 400.0 or x["cat"] == "cabinet") else 1,
            -(x["L"] * x["W"]),
            -(x["L"] * x["W"] * x["H"]),
            -x["weight"]
        ))

        pallets = []

        # 1. PACK LONG BOXES ON LONG PALLETS
        for box in long_boxes:
            packed = False
            for p in pallets:
                if p["spec"] == self.long_spec and p["current_weight"] + box["weight"] <= p["spec"]["max_W"]:
                    if self.try_pack_box(p, box, custom_max_h=70.0):
                        packed = True
                        break
            if not packed:
                new_p = {"spec": self.long_spec, "packed_boxes": [], "current_weight": 0.0}
                if self.try_pack_box(new_p, box, custom_max_h=70.0):
                    pallets.append(new_p)

        # 2. PACK STANDARD BOXES (ALWAYS CREATE 48x40 STANDARD PALLETS FOR NEW PALLETS)
        for box in std_boxes:
            packed = False

            # First: Try existing standard pallets
            for p in pallets:
                if p["spec"] == self.std_spec and p["current_weight"] + box["weight"] <= p["spec"]["max_W"]:
                    if self.try_pack_box(p, box, custom_max_h=70.0):
                        packed = True
                        break
            if packed: continue

            # Second: Try existing long pallets (fill gaps alongside long items)
            for p in pallets:
                if p["spec"] == self.long_spec and p["current_weight"] + box["weight"] <= p["spec"]["max_W"]:
                    if self.try_pack_box(p, box, custom_max_h=70.0):
                        packed = True
                        break
            if packed: continue

            # Third: Create a NEW STANDARD PALLET (48x40)
            new_p = {"spec": self.std_spec, "packed_boxes": [], "current_weight": 0.0}
            if self.try_pack_box(new_p, box, custom_max_h=70.0):
                pallets.append(new_p)

        # 3. AUTO-DOWNGRADE & RE-PACK FAILSAFE FOR ALL PALLETS
        # If a pallet is designated as long_spec but contains NO long boxes,
        # force downgrade it to std_spec (48x40) and re-pack its boxes tightly.
        final_pallets = []
        for p in pallets:
            if p["spec"] == self.long_spec:
                has_actual_long_box = any(
                    max(b["orig_L"], b["orig_W"], b["orig_H"]) > 48.0 or
                    (bool(re.search(r'(96|P3096|F696|F396|-B$|B$)', str(b["sku"]).upper())) and any(k in str(b["sku"]).upper() for k in ["P18", "P24", "P30", "P36", "OC", "F3", "F6"]))
                    for b in p["packed_boxes"]
                )
                if not has_actual_long_box:
                    repacked_p = {"spec": self.std_spec, "packed_boxes": [], "current_weight": 0.0}
                    unpacked = []
                    for pb in p["packed_boxes"]:
                        box_dict = {
                            "sku": pb["sku"], "L": pb["orig_L"], "W": pb["orig_W"], "H": pb["orig_H"],
                            "weight": pb["unit_weight"], "cat": "cabinet",
                            "orig_L": pb["orig_L"], "orig_W": pb["orig_W"], "orig_H": pb["orig_H"],
                            "unit_weight": pb["unit_weight"], "dim_source": pb["dim_source"], "wt_source": pb["wt_source"]
                        }
                        if not self.try_pack_box(repacked_p, box_dict, custom_max_h=70.0):
                            unpacked.append(box_dict)
                    
                    final_pallets.append(repacked_p)
                    
                    for ub in unpacked:
                        packed_ub = False
                        for fp in final_pallets:
                            if fp["spec"] == self.std_spec and self.try_pack_box(fp, ub, custom_max_h=70.0):
                                packed_ub = True
                                break
                        if not packed_ub:
                            add_p = {"spec": self.std_spec, "packed_boxes": [], "current_weight": 0.0}
                            if self.try_pack_box(add_p, ub, custom_max_h=70.0):
                                final_pallets.append(add_p)
                    continue

            final_pallets.append(p)

        return [p for p in final_pallets if len(p["packed_boxes"]) > 0]

def clean_and_standardize_sku_key(sku_str):
    s = str(sku_str).upper().strip()
    for prefix in ["DW", "SC", "GS", "BS", "SMS", "SJ", "CDSH"]:
        if s.startswith(prefix + "-"): s = s[len(prefix)+1:]
        elif s.startswith(prefix): s = s[len(prefix):]
    if s.startswith("AC-"): s = s[3:]
    elif s.startswith("AC"): s = s[2:]
    s = re.sub(r'\s*\d+\s*PCS', '', s)
    s = re.sub(r'\s*\d*\s*SET', '', s)
    s = s.replace("KIT", "")
    if s.startswith("VDB"): s = s.replace("VDB", "DB")
    if s.startswith("DVB"): s = s.replace("DVB", "DB")
    if s.startswith("QRM"): s = s.replace("QRM", "QR")
    if s.startswith("SLB"): s = s.replace("SLB", "BLS")
    s = re.sub(r'[\s\-\/\*\_]', '', s)
    s = re.sub(r'W(\d+)', r'\1', s)
    return s

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "No input file provided"}))
        sys.exit(1)

    input_file = sys.argv[1]
    if not os.path.exists(input_file):
        print(json.dumps({"error": f"Input file not found: {input_file}"}))
        sys.exit(1)

    try:
        with open(input_file, 'r', encoding='utf-8') as f:
            raw_payload = json.load(f)

        items_input = raw_payload.get("items", []) if isinstance(raw_payload, dict) else raw_payload

        catalog_path = os.path.join(os.path.dirname(__file__), "catalog.json")
        catalog_map = {}
        if os.path.exists(catalog_path):
            with open(catalog_path, 'r', encoding='utf-8-sig') as cat_f:
                try:
                    cat_data = json.load(cat_f)
                    for item in cat_data:
                        raw_sku = str(item.get("sku", "")).upper().strip()
                        clean_k = clean_and_standardize_sku_key(raw_sku)
                        dims = item.get("dimensions", {})
                        catalog_map[clean_k] = {
                            "depth": float(dims["length_in"]) if dims.get("length_in") is not None else None,
                            "width": float(dims["width_in"]) if dims.get("width_in") is not None else None,
                            "height": float(dims["height_in"]) if dims.get("height_in") is not None else None,
                            "weight": float(item["weight_lbs"]) if item.get("weight_lbs") is not None else None,
                            "pcs_per_box": int(item.get("pcs_per_box", 1))
                        }
                except Exception:
                    pass

        computed_order = []
        for row in items_input:
            color = row.get("color", "").strip()
            base_sku = row.get("sku", "").strip().upper()
            qty = int(row.get("qty", 0))
            if not base_sku or qty <= 0: continue

            full_sku = f"{color}-{base_sku}" if color and not base_sku.startswith(color) else base_sku
            lookup_key = clean_and_standardize_sku_key(base_sku)

            match = catalog_map.get(lookup_key)
            if not match:
                for k, v in catalog_map.items():
                    if lookup_key in k or k in lookup_key:
                        match = v
                        break

            if match and match["depth"] and match["width"] and match["height"]:
                depth, width, height = match["depth"], match["width"], match["height"]
                dim_source = "catalog"
            else:
                is_long_b = lookup_key.endswith("B") or "96" in lookup_key
                depth = 96.0 if is_long_b else 36.0
                width = 24.0 if is_long_b else 30.0
                height = 5.0 if is_long_b else 6.0
                dim_source = "guessed"

            weight = match["weight"] if (match and match["weight"]) else width * 1.5
            wt_source = "catalog" if (match and match["weight"]) else "guessed"

            computed_order.append({
                "sku": full_sku, "qty": qty, "weight_lbs": weight, "depth_in": depth, "width_in": width, "height_in": height,
                "orig_L": depth, "orig_W": width, "orig_H": height, "unit_weight": weight, "dim_source": dim_source, "wt_source": wt_source
            })

        packer = Gravity3DPacker()
        pallets_result = packer.execute_packing(computed_order)

        output_pallets = []
        for idx, p in enumerate(pallets_result):
            spec = p["spec"]
            max_h = max([box["z"] + box["dz"] for box in p["packed_boxes"]], default=0.0)
            allowed_W = spec["W"] + spec.get("overhang_W", 0.0)
            output_pallets.append({
                "pallet_id": idx + 1,
                "dimension": f"{int(spec['L'])} × {int(allowed_W)} × {int(max_h)}",
                "weight": f"{int(p['current_weight'])} lbs",
                "spec": spec,
                "boxes": p["packed_boxes"]
            })

        print(json.dumps({"pallets": output_pallets}))

    except Exception as e:
        print(json.dumps({"error": str(e)}))

if __name__ == "__main__":
    main()