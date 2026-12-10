"""Draw the Songyin Market collection at native resolution, with the SRW town palette."""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / "frontend/public/assets/pixel/props/market"
# Walnut and parchment from noticeboard/table_cloth, brass from crystal_amber,
# glazed blue and pine green from crystal_cyan and the two town banners.
INK, SHADE, BARK, WOOD, OAK, HONEY = "#4c3542", "#603e49", "#784d51", "#99635c", "#b37d63", "#ca9869"
CREAM, PAPER, PEARL = "#dec394", "#efd59a", "#f5f5f5"
GOLD, COPPER, RUST, RED = "#dcaa33", "#dc8033", "#9f4848", "#d25642"
PINE, LEAF, SAGE, MOSS = "#2b4041", "#355b46", "#40794a", "#90b56f"
NAVY, BLUE, TEAL, AQUA, SKY = "#404c76", "#497e88", "#67aba5", "#8edfe4", "#c8d2e2"
SLATE, STONE, SILVER = "#55596c", "#837491", "#a9a8c7"


class Sprite:
    def __init__(self, width, height):
        self.image = Image.new("RGBA", (width, height))
        self.draw = ImageDraw.Draw(self.image)

    def rect(self, box, color, outline=None):
        self.draw.rectangle(box, fill=color, outline=outline)

    def oval(self, box, color, outline=INK):
        self.draw.ellipse(box, fill=color, outline=outline)

    def poly(self, points, color, outline=INK):
        self.draw.polygon(points, fill=color, outline=outline)

    def line(self, points, color):
        self.draw.line(points, fill=color)

    def dots(self, points, color):
        self.draw.point(points, fill=color)

    def panel(self, box, fill=WOOD, light=HONEY, dark=SHADE):
        x, y, r, b = box
        self.rect(box, fill, INK)
        self.line([(x+1,b-1),(x+1,y+1),(r-1,y+1)], light)
        self.line([(r-1,y+2),(r-1,b-1),(x+2,b-1)], dark)

    def save(self, stem):
        self.image.save(OUT / (stem + ".png"), optimize=True)


def star(s, x, y, radius=5):
    # Asymmetric facets keep the left half in the light.
    r = radius
    pts = [(x,y-r),(x+2,y-1),(x+r,y-1),(x+3,y+1),(x+r-2,y+r),
           (x,y+r-2),(x-r+2,y+r),(x-3,y+1),(x-r,y-1),(x-2,y-1)]
    s.poly(pts, GOLD, SHADE)
    s.line([(x,y-r+2),(x-1,y),(x-3,y)], PAPER)
    s.line([(x,y+1),(x+2,y+2)], COPPER)


def pine(s, x, y, bright, dark):
    s.line([(x,y),(x,y+8)], dark)
    for offset, span in [(1,1),(3,2),(5,3)]:
        s.line([(x-span,y+offset+2),(x,y+offset),(x+span,y+offset+2)], dark)
        s.line([(x-span,y+offset+1),(x,y+offset-1)], bright)


def coin():
    s = Sprite(16,16)
    s.oval((1,1,14,14), COPPER)
    s.oval((2,1,13,13), GOLD, RUST)
    s.line([(2,7),(3,4),(5,2),(9,2)], PAPER)
    s.line([(9,13),(12,11),(13,8)], HONEY)
    s.poly([(6,4),(9,4),(11,6),(11,9),(8,12),(6,11),(4,8),(4,6)], COPPER, SHADE)
    s.line([(7,4),(8,2),(9,2)], SHADE)
    for x,y in [(7,5),(5,7),(9,7),(7,9)]:
        s.line([(x-1,y),(x,y+1),(x+1,y)], GOLD)
        s.dots([(x-1,y)], PAPER)
    s.dots([(7,11)], HONEY)
    s.save("pinecone_coin")


def garments():
    s = Sprite(32,32)
    for x in (2,28):
        s.panel((x,3,x+2,28))
        s.rect((x-1,28,x+3,30), BARK, INK)
    s.panel((1,2,30,6))
    s.rect((3,23,28,25), WOOD, SHADE)
    for x, (body,shadow,trim), hem in [(8,(LEAF,PINE,MOSS),23),(16,(RED,RUST,PAPER),25),(24,(CREAM,OAK,PEARL),22)]:
        s.line([(x,4),(x,7),(x-3,9),(x+3,9),(x,7)], SHADE)
        s.poly([(x-2,8),(x+2,8),(x+4,11),(x+4,16),(x+3,17),
                (x+4,hem-1),(x,hem),(x-4,hem-1),(x-3,16),(x-5,15),(x-4,11)], body)
        s.line([(x-2,9),(x,12),(x+2,9)], trim)
        s.line([(x,12),(x-1,hem-2)], shadow)
        s.line([(x+2,14),(x+2,hem-3)], shadow)
        s.line([(x-3,hem-2),(x-1,hem-1),(x+2,hem-2)], trim)
    s.save("tailor_rack_a")

    s = Sprite(32,32)
    s.panel((2,5,29,28))
    s.rect((5,8,26,24), SHADE, INK)
    for x in (2,26):
        s.panel((x,26,x+3,30))
    for x,y,w,c,hi in [(5,20,12,TEAL,AQUA),(7,17,11,LEAF,MOSS),(17,19,9,RED,PAPER),
                         (17,16,10,GOLD,PAPER),(6,9,12,RED,HONEY),(8,6,12,TEAL,AQUA),(17,8,10,NAVY,SKY)]:
        s.poly([(x+2,y),(x+w-1,y),(x+w,y+2),(x+w-1,y+4),(x+1,y+4),(x,y+2)], c)
        s.line([(x+2,y+1),(x+w-2,y+1)], hi)
        s.dots([(x+2,y+3)], hi)
    for y in (13,25):
        s.panel((1,y,30,y+3))
    s.poly([(19,12),(26,12),(26,21),(24,20),(22,22),(19,21)], NAVY)
    s.line([(20,15),(22,17),(24,15),(25,16)], GOLD)
    s.line([(20,19),(25,19)], TEAL)
    s.save("tailor_rack_b")

    s = Sprite(24,36)
    for x in (2,19):
        s.panel((x,14,x+2,31))
        s.poly([(x,29),(x+2,29),(x+3,33),(x+2,34),(x-1,34)], WOOD)
    s.rect((4,27,19,29), BARK, INK)
    s.poly([(5,5),(8,2),(14,1),(18,3),(20,6),(19,24),(16,28),(7,28),(3,25)], WOOD)
    s.poly([(6,6),(9,4),(15,3),(18,6),(17,23),(15,25),(7,26),(5,23)], BLUE, HONEY)
    s.poly([(7,7),(10,5),(15,5),(17,7),(16,21),(14,23),(7,24)], TEAL, None)
    s.line([(7,15),(15,7)], AQUA)
    s.line([(7,18),(16,9)], SKY)
    s.line([(9,22),(14,17)], AQUA)
    s.dots([(3,16),(20,16),(10,2)], GOLD)
    s.save("tailor_mirror")

    s = Sprite(16,28)
    s.panel((6,16,9,25))
    s.oval((2,24,13,27), WOOD)
    s.oval((6,0,10,5), HONEY)
    s.poly([(5,4),(10,4),(14,7),(15,12),(12,14),(10,11),(12,18),(13,21),(9,22),
            (3,21),(4,12),(2,15),(0,13),(2,7)], LEAF)
    s.line([(4,6),(8,10),(11,5)], CREAM)
    s.line([(8,10),(6,15),(5,20)], MOSS)
    s.line([(5,13),(10,13)], GOLD)
    s.line([(10,14),(11,17)], COPPER)
    s.dots([(2,13),(12,12),(9,20)], MOSS)
    s.save("tailor_mannequin")


def vats():
    s = Sprite(32,24)
    for x,y,c,hi in [(9,1,NAVY,SILVER),(0,8,BLUE,AQUA),(17,8,RUST,RED)]:
        s.poly([(x,y+4),(x+14,y+4),(x+13,y+13),(x+10,y+15),(x+4,y+15),(x+1,y+12)], WOOD)
        for dx in (3,7,11):
            s.line([(x+dx,y+6),(x+dx,y+13)], BARK)
            s.dots([(x+dx+1,y+8)], HONEY)
        s.line([(x+1,y+10),(x+4,y+12),(x+10,y+12),(x+13,y+10)], SLATE)
        s.oval((x,y,x+14,y+8), HONEY)
        s.oval((x+2,y+2,x+12,y+6), c, SHADE)
        s.line([(x+3,y+4),(x+5,y+3),(x+7,y+3)], hi)
        s.dots([(x+10,y+4)], hi)
    s.save("dye_vats")


def scrolls():
    s = Sprite(32,32)
    for x in (2,26):
        s.panel((x,4,x+3,30))
    s.panel((2,3,29,7))
    for y in (7,18):
        s.rect((5,y,26,y+7), SHADE, INK)
        for x,rise in [(6,1),(12,-1),(18,0),(23,1)]:
            s.poly([(x+1,y+rise),(x+4,y+rise),(x+3,y+8),(x-1,y+8)], CREAM)
            s.line([(x+2,y+rise+1),(x+3,y+rise+1)], PAPER)
            s.line([(x,y+4),(x+3,y+4)], COPPER)
            s.dots([(x+1,y+4),(x+3,y+5)], GOLD)
        s.panel((1,y+8,30,y+11))
    s.save("scroll_stand")


def stele():
    s = Sprite(32,48)
    s.poly([(5,15),(8,9),(12,7),(15,2),(18,4),(20,8),(25,9),(27,14),
            (26,37),(29,40),(29,43),(2,43),(2,40),(5,37)], SLATE)
    s.poly([(7,14),(10,11),(15,9),(22,11),(24,14),(23,37),(7,37)], BLUE, PINE)
    s.line([(6,35),(7,15),(11,11)], SILVER)
    s.line([(23,12),(25,15),(24,36)], TEAL)
    star(s,16,8,6)
    s.panel((9,16,22,34), LEAF, TEAL, PINE)
    pine(s,15,17,MOSS,TEAL)
    for x,y in [(12,29),(16,29),(19,29),(12,31),(17,32)]:
        s.line([(x,y),(x+1,y)], CREAM)
    s.line([(6,36),(12,37),(19,36),(25,37)], TEAL)
    s.panel((3,38,28,42), BLUE, SKY, SLATE)
    s.panel((1,42,30,46), SLATE, SILVER, INK)
    for x in (6,13,20):
        s.line([(x,40),(x+1,39),(x+2,40)], TEAL)
    s.save("star_stele")


def boards():
    s = Sprite(48,36)
    for x in (3,40):
        s.panel((x,20,x+4,34))
    s.panel((1,3,46,30))
    s.panel((4,6,43,27), OAK, BARK, HONEY)
    for x,y in [(5,9),(15,17),(28,13),(37,23),(21,25),(8,25),(30,7),(41,11)]:
        s.dots([(x,y),(x+2,y+1)], WOOD)
    s.line([(4,8),(15,11),(26,12),(43,7)], SHADE)
    for x,y,c,hair,face in [(6,9,TEAL,BARK,CREAM),(17,12,RED,INK,HONEY),(29,9,LEAF,WOOD,PAPER),(35,16,NAVY,SHADE,CREAM)]:
        s.rect((x+1,y+1,x+8,y+11), BARK)
        s.rect((x,y,x+7,y+10), PAPER)
        s.rect((x+1,y+1,x+6,y+7), c)
        s.rect((x+2,y+2,x+5,y+4), hair)
        s.rect((x+3,y+4,x+4,y+5), face)
        s.line([(x+2,y+7),(x+3,y+6),(x+5,y+7)], CREAM)
        s.dots([(x+3,y),(x+2,y+9)], RUST)
    s.panel((17,1,30,5), PINE, HONEY, SHADE)
    s.line([(21,3),(26,3)], GOLD)
    s.save("photo_wall_board")

    s = Sprite(36,32)
    for x in (4,28):
        s.panel((x,8,x+3,30))
    s.panel((3,8,32,25))
    s.rect((6,10,29,22), OAK, BARK)
    for x,y in [(6,11),(14,10),(23,12)]:
        s.poly([(x,y),(x+6,y),(x+6,y+9),(x+4,y+10),(x,y+9)], PAPER, WOOD)
        s.line([(x+3,y+1),(x+3,y+4)], GOLD)
        s.line([(x+1,y+2),(x+5,y+2)], COPPER)
        s.line([(x+1,y+6),(x+4,y+6)], WOOD)
        s.dots([(x+2,y+8),(x+4,y+8)], WOOD)
    s.poly([(1,6),(7,1),(28,1),(34,6),(35,9),(1,9),(0,8)], LEAF)
    for x in (5,11,17,23,29):
        s.line([(x,3),(x-2,6)], MOSS)
    s.line([(2,7),(33,7)], TEAL)
    s.line([(2,9),(33,9)], SHADE)
    s.save("bounty_board")


def frames():
    for filled in (False, True):
        s = Sprite(24,24)
        s.panel((1,2,22,21), WOOD)
        s.panel((4,5,19,18), PINE if filled else CREAM, GOLD if filled else BARK, HONEY)
        for x,y in [(2,3),(20,3),(2,19),(20,19)]:
            s.dots([(x,y),(x+1,y+1)], GOLD)
        if filled:
            for x,y,n,c in [(6,8,3,TEAL),(10,8,4,GOLD),(8,10,5,AQUA),(14,10,2,TEAL),(8,12,2,GOLD),(11,12,5,TEAL),(6,15,4,MOSS)]:
                s.line([(x,y),(x+n-1,y)], c)
        else:
            # Empty linen mount, recessed with a two-pixel cast shadow.
            s.rect((6,7,17,16), "#e1d6be")
            s.line([(6,16),(6,7),(17,7)], CREAM)
        s.save("code_frame_filled" if filled else "code_frame_empty")

    s = Sprite(20,24)
    s.panel((1,1,18,22), COPPER, PAPER, RUST)
    s.rect((4,4,15,19), PAPER, SHADE)
    pine(s,9,5,LEAF,MOSS)
    s.line([(6,14),(13,14)], BARK)
    s.line([(6,16),(10,16)], OAK)
    s.oval((12,16,14,18), RED, RUST)
    s.save("trophy_diploma")

    s = Sprite(20,24)
    s.panel((1,1,18,22))
    s.rect((4,4,15,19), PINE, SHADE)
    s.poly([(5,4),(8,4),(10,9),(12,4),(15,4),(12,11),(9,12)], RED, RUST)
    s.line([(6,5),(9,10)], CREAM)
    star(s,10,13,5)
    s.line([(7,19),(12,19)], GOLD)
    s.save("trophy_medal")

    s = Sprite(20,24)
    s.poly([(1,9),(5,5),(17,5),(19,8),(18,18),(15,21),(2,20)], SHADE)
    s.poly([(2,9),(5,6),(16,6),(18,8),(15,11),(2,11)], BARK)
    s.poly([(2,12),(15,12),(15,19),(2,18)], SHADE)
    s.line([(3,10),(14,10),(17,7)], GOLD)
    s.line([(5,8),(7,7),(9,8),(11,7),(13,8)], HONEY)
    s.line([(3,16),(5,18),(8,18)], HONEY)
    s.line([(14,15),(13,18),(11,18)], HONEY)
    s.rect((7,10,10,14), GOLD, INK)
    s.dots([(8,12),(13,7),(6,8)], PAPER)
    s.save("trophy_zen_box")


def cottage():
    s = Sprite(48,32)
    for x in range(3,46,3):
        s.line([(x,2),(x-1,4)], CREAM)
        s.line([(x,27),(x+1,30)], HONEY)
    s.panel((1,4,46,27), RUST, RED, SHADE)
    s.rect((3,6,44,25), RED, GOLD)
    s.rect((6,9,41,22), RUST, BARK)
    for x in range(8,42,4):
        s.dots([(x,7),(x+1,8),(x,24),(x+1,23)], PAPER)
    for x,r in [(12,3),(24,6),(36,3)]:
        s.poly([(x,15-r),(x+r+1,15),(x,15+r),(x-r-1,15)], GOLD, HONEY)
        s.poly([(x,17-r),(x+r-1,15),(x,13+r),(x-r+1,15)], LEAF, None)
        s.dots([(x,15)], PAPER)
    s.save("cottage_rug")

    s = Sprite(32,24)
    for x in (3,24):
        s.panel((x,15,x+4,22))
    s.panel((2,12,29,18))
    s.rect((5,14,16,17), OAK, SHADE)
    s.dots([(10,15),(11,15),(23,15)], GOLD)
    s.poly([(4,8),(27,8),(31,12),(30,14),(1,14),(0,12)], HONEY)
    s.line([(2,12),(29,12)], OAK)
    s.oval((4,9,11,11), GOLD)
    s.line([(7,9),(7,4)], SHADE)
    s.poly([(5,1),(9,1),(12,6),(11,7),(3,7),(2,6)], GOLD)
    s.line([(5,3),(4,5),(8,5)], PAPER)
    s.poly([(13,8),(18,7),(20,8),(25,7),(27,10),(21,12),(19,11),(14,12)], PAPER, BARK)
    s.line([(19,8),(20,10)], HONEY)
    s.dots([(16,9),(22,9),(23,8)], OAK)
    s.save("cottage_desk")

    s = Sprite(32,36)
    s.panel((2,3,29,32))
    s.rect((5,6,26,29), SHADE, INK)
    colors=[(RED,RUST),(TEAL,BLUE),(GOLD,COPPER),(LEAF,PINE),(SILVER,NAVY)]
    for row,bottom in enumerate((14,27)):
        for i,(x,w,h) in enumerate([(5,3,7),(9,3,8),(13,4,6),(18,3,9),(22,4,7)]):
            c,shadow=colors[(i+row*2)%5]
            lean = 1 if i==4 else 0
            y=bottom-h
            s.poly([(x-lean,y),(x+w-1-lean,y),(x+w-1,bottom),(x,bottom)], c, shadow)
            s.line([(x+1-lean,y+1),(x+1,bottom-1)], c)
            s.line([(x+1-lean,y+2),(x+w-2-lean,y+2)], CREAM)
            s.dots([(x+1,bottom-2)], GOLD)
        s.panel((2,bottom+1,29,bottom+4))
    s.panel((1,1,30,5))
    for x in (3,25):
        s.rect((x,32,x+3,34), BARK, INK)
    s.save("cottage_bookshelf")

    s = Sprite(16,32)
    s.oval((2,26,13,30), WOOD)
    s.oval((4,26,11,28), GOLD, BARK)
    s.panel((6,11,9,27), COPPER, GOLD, BARK)
    s.oval((5,22,10,25), HONEY)
    s.line([(12,9),(12,16)], SHADE)
    s.dots([(12,16)], GOLD)
    s.poly([(5,2),(10,2),(12,6),(15,11),(14,13),(2,13),(0,11),(3,6)], GOLD)
    s.poly([(5,3),(7,3),(5,10),(2,10)], PAPER, None)
    s.line([(10,4),(12,10)], COPPER)
    s.line([(2,11),(13,11)], CREAM)
    s.oval((6,0,9,3), HONEY)
    s.save("cottage_lamp")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    coin()
    garments()
    vats()
    scrolls()
    stele()
    boards()
    frames()
    cottage()
