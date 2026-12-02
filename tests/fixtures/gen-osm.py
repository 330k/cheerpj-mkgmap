"""Generate a small synthetic OSM XML file (Japanese names) for pipeline tests.

Usage: python3 gen-osm.py OUT.osm [GRID]
"""
import sys

out = sys.argv[1]
grid = int(sys.argv[2]) if len(sys.argv) > 2 else 40
lat0, lon0, step = 33.55, 133.50, 0.002
nid = 0
wid = 0
nodes, ways, rels = [], [], []


def node(lat, lon, tags=None):
    global nid
    nid += 1
    nodes.append((nid, lat, lon, tags or {}))
    return nid


def way(refs, tags):
    global wid
    wid += 1
    ways.append((wid, refs, tags))
    return wid


ids = [[node(lat0 + r * step, lon0 + c * step) for c in range(grid)] for r in range(grid)]
hw = ["primary", "secondary", "tertiary", "residential", "residential", "unclassified"]
for r in range(0, grid, 2):
    t = "motorway" if r == 0 else hw[(r // 2) % len(hw)]
    tags = {"highway": t, "name": f"東西{r}号線"}
    if t == "motorway":
        tags.update({"ref": "E1", "oneway": "yes"})
    way(ids[r], tags)
for c in range(0, grid, 3):
    way([ids[r][c] for r in range(grid)], {"highway": hw[(c // 3) % len(hw)], "name": f"南北{c}通り"})
# landuse / water polygons
for k, (tag, val, name) in enumerate([
    ("landuse", "residential", "住宅地"), ("leisure", "park", "中央公園"),
    ("natural", "water", "大池"), ("landuse", "forest", "鎮守の森"),
    ("amenity", "school", "第一小学校"), ("landuse", "industrial", "工業団地"),
]):
    r0, c0 = 1 + (k // 3) * 10, 1 + (k % 3) * 10
    sq = [ids[r0][c0], ids[r0][c0 + 1], ids[r0 + 1][c0 + 1], ids[r0 + 1][c0]]
    way(sq + [sq[0]], {tag: val, "name": name})
way([ids[5][5 + i] for i in range(6)], {"waterway": "river", "name": "鏡川"})
way([ids[grid - 1][i] for i in range(grid)], {"railway": "rail", "name": "土讃線"})
pois = [("amenity", "restaurant", "うどん屋"), ("amenity", "cafe", "喫茶店"),
        ("shop", "convenience", "コンビニ"), ("amenity", "fuel", "ガソリンスタンド"),
        ("tourism", "hotel", "旅館"), ("amenity", "hospital", "市民病院"),
        ("amenity", "post_office", "郵便局"), ("railway", "station", "高知駅"),
        ("amenity", "place_of_worship", "神社"), ("natural", "peak", "五台山")]
for i, (k, v, n) in enumerate(pois):
    node(lat0 + (i + 0.5) * step * 3, lon0 + (i + 0.5) * step * 3, {k: v, "name": n})
node(lat0 + grid * step / 2, lon0 + grid * step / 2, {"place": "city", "name": "テスト市", "population": "300000"})


def esc(s):
    return s.replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")


with open(out, "w", encoding="utf-8") as f:
    f.write("<?xml version='1.0' encoding='UTF-8'?>\n<osm version='0.6' generator='gen-osm'>\n")
    f.write(f"<bounds minlat='{lat0}' minlon='{lon0}' maxlat='{lat0 + grid * step}' maxlon='{lon0 + grid * step}'/>\n")
    for i, la, lo, t in nodes:
        f.write(f"<node id='{i}' version='1' lat='{la:.7f}' lon='{lo:.7f}'")
        if t:
            f.write(">" + "".join(f"<tag k='{k}' v=\"{esc(v)}\"/>" for k, v in t.items()) + "</node>\n")
        else:
            f.write("/>\n")
    for i, refs, t in ways:
        f.write(f"<way id='{i}' version='1'>" + "".join(f"<nd ref='{r}'/>" for r in refs)
                + "".join(f"<tag k='{k}' v=\"{esc(v)}\"/>" for k, v in t.items()) + "</way>\n")
    f.write("</osm>\n")
print(f"wrote {out}: {len(nodes)} nodes, {len(ways)} ways")
