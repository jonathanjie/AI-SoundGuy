"""Restricted, offline reference matcher. Only supports the known benchmark actions."""


def signal_rule(rows):
    changed = []
    for name, r in rows.items():
        if name == "Mix":
            continue
        diff = [b - a for a, b in zip(r["a"], r["b"], strict=True)]
        if max(map(abs, diff)) > 0.2:
            changed.append((name, diff))
    if not changed:
        return "none"
    if len(changed) != 1:
        return "unsure"
    name, d = changed[0]
    if name not in ("Bass", "Drums"):
        return "unsure"

    def correction(role, delta):
        return name.lower() + "_" + role + ("_down" if delta > 0 else "_up")

    # Ignore near-silent bands where the quantization floor dominates.
    if abs(abs(d[0]) - 6) <= 0.3 and all(
        abs(v - d[0]) <= 0.5 for v, a in zip(d, rows[name]["a"], strict=True) if a > -85
    ):
        return correction("level", d[0])
    if abs(d[0]) <= 0.25:
        # The broadband gain cancels when comparing two band levels.
        role, tilt = ("low", d[2] - d[3]) if name == "Bass" else ("high", d[5] - d[4])
        if abs(tilt) >= 1:
            return correction(role, tilt)
    return "unsure"
