import json,base64,io,math
from pathlib import Path
from PIL import Image
import cairosvg
c=json.loads(Path('catalog.json').read_text())
# Hand-authored vector icons; original pilot artwork, not AI outputs.
O='#43314e'; gold='#ffc55f'; coral='#f57270'; green='#45ba8c'; blue='#76b9f5'; plum='#8f69c8'; cream='#ffedc7'
def ellipse(x,y,rx,ry,f):return f'<ellipse cx="{x}" cy="{y}" rx="{rx}" ry="{ry}" fill="{f}" stroke="{O}" stroke-width="7"/>'
def circle(x,y,r,f):return ellipse(x,y,r,r,f)
def path(d,f,stroke=O,w=7):return f'<path d="{d}" fill="{f}" stroke="{stroke}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round"/>'
def rect(x,y,w,h,r,f):return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{f}" stroke="{O}" stroke-width="7"/>'
def smile(x,y):return circle(x-23,y,5,O)+circle(x+23,y,5,O)+path(f'M{x-12} {y+13} Q{x} {y+26} {x+12} {y+13}','none',O,4)
def stars():return path('M63 76 L69 90 L84 96 L69 102 L63 117 L57 102 L42 96 L57 90Z',gold)+path('M250 55 L255 69 L269 74 L255 79 L250 93 L245 79 L231 74 L245 69Z',gold)
def bowl(fill):return path('M60 159 Q160 132 260 159 Q248 252 160 252 Q72 252 60 159Z',fill)+ellipse(160,158,100,26,cream)+smile(160,197)
def flower(x,y):return ''.join(ellipse(x+math.cos(a)*19,y+math.sin(a)*19,13,13,coral) for a in [i*math.pi/3 for i in range(6)])+circle(x,y,10,gold)
def add(cat,name,shape,premium=False):
    i=f'{cat}-{1+sum(x["category"]==cat for x in c["items"]):02}'
    svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 320 320">{shape}</svg>'
    Path('artwork').mkdir(exist_ok=True);Path('artwork',i+'.svg').write_text(svg)
    b=cairosvg.svg2png(bytestring=svg.encode());Path('assets',i+'.png').write_bytes(b)
    im=Image.open(io.BytesIO(b)).convert('RGBA');im.thumbnail((160,160));o=io.BytesIO();im.save(o,'WEBP',quality=86)
    c['items'].append({'id':i,'name':name,'category':cat,'premium':premium,'source':'MojiGlobe original vector pilot; v0.2.1','preview':'data:image/webp;base64,'+base64.b64encode(o.getvalue()).decode()})
# 48 original vector pilots; 4 free and 2 premium per theme.
collections=[('japanese','Japanese','🇯🇵','Food, seasons, crafts & celebrations'),('african','African · Regional cultures','🌍','A starter sampler across North, West, East & Southern Africa'),('american','American (USA)','🇺🇸','Everyday favorites, sports & celebrations'),('british','British','🇬🇧','Tea, traditions, sport & everyday icons'),('french','French','🇫🇷','Food, landmarks & celebrations'),('german','German','🇩🇪','Food, celebrations, crafts & everyday culture'),('italian','Italian','🇮🇹','Food, heritage, music & travel'),('spanish','Spanish','🇪🇸','Food, regional traditions & celebrations')]
idx=next(i for i,x in enumerate(c['collections']) if x['id']=='humor')
assert not any(x['id'] in {t[0] for t in collections} for x in c['collections']), 'Already added'
c['collections'][idx:idx]=[dict(id=a,name=b,icon=d,description=e) for a,b,d,e in collections]
red='#ed525d'; white='#fff9ef'; brown='#ae7044'; dark='#3e424d'; teal='#58c1b2'; pink='#f6a9c4'; sky='#e1f1ff'
def line(d,color=O,w=7):return path(d,'none',color,w)
def poly(points,f):return path('M'+' L'.join(f'{x} {y}' for x,y in points)+'Z',f)
def dots(coords,r=5,f=gold):return ''.join(circle(x,y,r,f) for x,y in coords)
def cup(body=blue,drink=brown):return path('M225 126 Q289 110 278 175 Q270 210 229 207','none',O,14)+path('M225 128 Q278 121 266 174 Q260 194 232 195','none',body,8)+path('M66 105 L240 105 L224 222 Q152 264 82 222Z',body)+ellipse(153,105,87,26,drink)+smile(153,163)+ellipse(153,249,112,15,cream)
def steam():return line('M119 70 Q96 51 122 32 M166 70 Q143 51 169 32',plum,6)
def rice():return path('M49 154 Q66 91 103 115 Q128 68 162 105 Q201 74 219 116 Q256 100 271 154Z',cream)
def mountain():return poly([(30,249),(154,51),(290,249)],blue)+poly([(154,51),(207,131),(178,121),(158,143),(135,120),(106,132)],white)
def flagwaves(colors):return ''.join(path(f'M65 {85+42*i} Q116 {65+42*i} 160 {85+42*i} Q207 {105+42*i} 255 {85+42*i} L255 {127+42*i} Q207 {147+42*i} 160 {127+42*i} Q116 {107+42*i} 65 {127+42*i}Z',f,O,3) for i,f in enumerate(colors))+line('M65 72 V269',O,9)
def bread():return path('M43 205 Q48 122 139 95 Q233 68 277 167 Q282 218 239 231 L83 253 Q44 254 43 205Z',gold)+line('M104 123 l35 50 M159 107 l33 49 M215 117 l26 40',cream,12)
def fan(color=coral):return path('M160 247 L41 115 Q160 3 279 115Z',color)+''.join(line(f'M160 247 L{x} {y}',O,4) for x,y in [(69,92),(111,69),(160,60),(209,69),(251,92)])+circle(160,247,13,gold)
def tower():return path('M147 32 L173 32 L180 103 L216 201 L253 265 L207 265 Q160 195 113 265 L67 265 L104 201 L140 103Z',brown)+rect(110,163,100,17,3,cream)+rect(128,94,64,15,3,cream)+line('M160 42 V196 M119 194 L198 194',O,4)
def football():return circle(160,160,108,white)+poly([(160,113),(205,147),(187,202),(133,202),(115,147)],dark)+line('M160 113 L160 54 M205 147 L252 129 M187 202 L219 247 M133 202 L101 247 M115 147 L68 129',O,8)+stars()
def pizza():return path('M41 80 Q160 20 279 80 L160 279Z',gold)+path('M53 87 Q160 48 267 87 L160 250Z',cream)+dots([(130,116),(192,107),(161,179)],17,red)+line('M106 91 l17 12 M203 150 l15 -9',green,8)
# Japan
add('japanese','Sakura blossom', ''.join(ellipse(160+math.cos(a)*57,160+math.sin(a)*57,45,45,pink) for a in [i*2*math.pi/5-math.pi/2 for i in range(5)])+circle(160,160,35,gold)+smile(160,153))
add('japanese','Onigiri rice ball',path('M160 54 Q185 54 262 201 Q283 253 230 262 L90 262 Q37 253 58 201 Q135 54 160 54Z',white)+rect(114,188,92,74,11,dark)+smile(160,148))
add('japanese','Matcha tea',cup(green,'#89b85d')+steam())
add('japanese','Mount Fuji',circle(225,75,38,coral)+mountain()+line('M45 266 Q103 250 160 266 T275 266',teal,8))
add('japanese','Maneki-neko lucky cat',path('M80 122 L65 55 L126 86 Q160 73 194 86 L240 55 L231 124 Q270 166 236 203 Q211 225 160 225 Q109 225 84 203 Q50 166 80 122Z',white)+ellipse(160,238,62,39,white)+rect(113,210,94,19,8,red)+circle(160,230,13,gold)+ellipse(239,119,27,55,white)+smile(160,153)+dots([(94,146),(222,153)],9,pink),True)
add('japanese','Japanese folding fan',fan(pink)+flower(151,113),True)
# Africa, region-specific references, no generic national characterization.
add('african','Moroccan mint tea · North Africa',cup(teal,gold)+steam()+path('M178 99 Q159 69 182 59 Q209 69 178 99Z',green)+path('M185 94 Q209 64 232 78 Q224 103 185 94Z',green))
add('african','Jollof rice · West Africa',bowl(red)+''.join(line(f'M{x} {y} l9 -5',f,5) for x,y,f in [(85,155,gold),(110,147,coral),(140,162,green),(171,149,gold),(204,158,coral),(232,151,gold)]))
add('african','Coffee jebena · Ethiopia',path('M159 66 L181 66 L181 127 Q257 144 247 209 Q238 264 160 264 Q82 264 73 209 Q63 144 139 127 L139 66Z',dark)+path('M227 159 Q290 93 270 185 L246 212','none',O,11)+path('M86 173 L41 126 L36 106 Q64 109 93 143Z',dark)+ellipse(160,66,29,12,brown)+line('M104 220 Q160 238 216 220',gold,7))
add('african','King protea · South Africa',line('M160 214 V280',green,13)+path('M160 257 Q94 199 73 231 Q102 268 160 257Z',green)+''.join(ellipse(160+math.cos(a)*65,148+math.sin(a)*58,31,42,pink) for a in [i*math.pi/5 for i in range(10)])+circle(160,148,53,cream)+dots([(143,139),(169,139),(156,161)],6,gold))
add('african','Djembe drum · West Africa',path('M82 87 L238 87 Q233 154 191 178 L210 266 Q160 283 110 266 L129 178 Q87 154 82 87Z',brown)+ellipse(160,87,78,31,cream)+line('M91 114 L128 174 L111 261 M130 118 L152 181 L151 270 M187 118 L170 181 L180 270 M229 114 L192 174 L209 261',gold,5)+line('M115 247 H205',teal,8),True)
add('african','Kanga-inspired textile · East Africa',rect(48,60,224,200,9,teal)+rect(64,76,192,168,4,gold)+rect(83,95,154,130,3,coral)+''.join(flower(x,y) for x,y in [(113,128),(207,128),(160,160),(113,192),(207,192)])+line('M64 225 H256 M64 95 H256',O,4),True)
# USA
add('american','American cheeseburger',path('M48 141 Q50 68 160 68 Q270 68 272 141Z',gold)+rect(46,150,228,26,13,green)+rect(50,175,220,30,15,brown)+poly([(68,171),(249,171),(204,210),(163,189),(113,208)],gold)+path('M50 213 L270 213 Q265 258 160 258 Q55 258 50 213Z',gold)+dots([(96,113),(146,91),(181,112),(227,116)],3,cream)+smile(160,124))
add('american','Baseball',circle(160,160,110,white)+line('M98 69 Q160 160 98 251 M222 69 Q160 160 222 251',red,6)+''.join(line(f'M{x-8} {y-4} l16 8',red,4) for x,y in [(110,96),(127,124),(132,154),(128,184),(113,216),(210,96),(193,124),(188,154),(192,184),(207,216)]))
add('american','July Fourth fireworks',stars()+''.join(line(f'M160 138 L{160+math.cos(a)*104:.1f} {138+math.sin(a)*104:.1f}',f,9) for a,f in [(i*math.pi/4,[red,blue,gold][i%3]) for i in range(8)])+circle(160,138,22,gold)+line('M160 180 Q183 223 155 272',plum,6))
add('american','Apple pie',path('M49 165 L271 165 L246 252 L74 252Z',brown)+ellipse(160,165,111,44,gold)+line('M77 145 L207 198 M110 127 L245 182 M81 185 L213 134 M122 204 L251 151',cream,13)+smile(160,222))
add('american','Liberty torch',path('M121 128 L199 128 L184 278 L136 278Z',teal)+rect(100,111,120,28,9,green)+path('M160 35 Q222 85 193 111 L125 111 Q96 83 142 62 Q146 45 160 35Z',gold)+path('M159 72 Q184 92 176 110 L142 110 Q132 95 159 72Z',coral)+stars(),True)
add('american','Yellow school bus',rect(34,99,251,130,21,gold)+rect(50,113,205,55,5,sky)+line('M98 116 V167 M149 116 V167 M200 116 V167',O,5)+rect(41,178,237,14,4,brown)+circle(90,233,29,dark)+circle(232,233,29,dark)+circle(90,233,12,cream)+circle(232,233,12,cream),True)
# Britain
add('british','Afternoon tea',cup(blue,brown)+steam())
add('british','Red telephone box',rect(81,62,158,206,12,red)+path('M81 62 Q160 16 239 62Z',red)+rect(101,84,118,26,3,cream)+rect(104,121,112,121,4,sky)+line('M160 121 V242 M104 160 H216 M104 201 H216',red,8)+rect(99,255,122,16,4,dark))
add('british','Fish and chips',path('M48 143 L272 143 L236 267 L84 267Z',cream)+''.join(rect(x,y,20,105,7,gold) for x,y in [(81,78),(106,64),(133,82),(158,69),(186,82)])+path('M62 170 Q136 95 229 151 L259 192 L228 212 Q144 243 62 170Z',brown)+line('M99 158 Q148 141 198 159',gold,8)+smile(150,188))
add('british','Football fan',football())
add('british','London double-decker bus',rect(37,64,247,170,19,red)+rect(50,80,218,53,7,sky)+rect(50,150,218,45,7,sky)+line('M104 82 V132 M158 82 V132 M212 82 V132 M104 151 V194 M158 151 V194 M212 151 V194',O,5)+circle(91,236,26,dark)+circle(235,236,26,dark)+circle(91,236,10,cream)+circle(235,236,10,cream),True)
add('british','Scone with jam',ellipse(160,229,119,38,blue)+ellipse(160,193,92,47,gold)+ellipse(160,162,87,29,red)+ellipse(160,139,82,34,cream)+ellipse(160,113,86,37,gold)+dots([(126,109),(163,96),(198,116)],5,brown)+smile(160,191),True)
# France
add('french','Croissant',path('M44 139 Q95 39 160 73 Q225 39 276 139 Q292 220 224 246 Q234 195 191 164 Q160 149 129 164 Q86 195 96 246 Q28 220 44 139Z',gold)+line('M88 91 Q78 148 129 164 M232 91 Q242 148 191 164 M133 77 Q119 129 145 151 M187 77 Q201 129 175 151',brown,7)+smile(160,112))
add('french','Eiffel Tower',tower()+stars())
add('french','Baguette',bread()+smile(160,201))
add('french','French tricolor',path('M65 80 Q112 58 160 80 T255 80 L255 208 Q210 230 160 208 T65 208Z',white)+path('M65 80 Q96 66 128 73 L128 201 Q95 195 65 208Z',blue)+path('M192 87 Q224 91 255 80 L255 208 Q224 221 192 216Z',red)+line('M65 68 V269',O,9))
add('french','Macaron trio', ''.join(ellipse(x,y,52,35,f)+rect(x-49,y-4,98,13,5,cream) for x,y,f in [(111,124,pink),(207,153,green),(140,211,plum)])+stars(),True)
add('french','French café',cup(cream,brown)+steam()+flower(243,59),True)
# Germany
add('german','Pretzel',line('M160 218 C94 257 41 210 54 153 C65 103 117 79 160 144 C203 79 255 103 266 153 C279 210 226 257 160 218 M160 144 L106 238 M160 144 L214 238',O,38)+line('M160 218 C94 257 41 210 54 153 C65 103 117 79 160 144 C203 79 255 103 266 153 C279 210 226 257 160 218 M160 144 L106 238 M160 144 L214 238',brown,25)+dots([(82,143),(117,126),(200,126),(238,143),(82,206),(237,206)],4,cream))
add('german','German tricolor',flagwaves([dark,red,gold]))
add('german','Gingerbread heart',path('M160 97 C106 26 27 77 51 158 Q75 218 160 271 Q245 218 269 158 C293 77 214 26 160 97Z',brown)+path('M160 119 C114 60 61 95 78 151 Q99 200 160 241 Q221 200 242 151 C259 95 206 60 160 119Z','none',cream,10)+smile(160,153))
add('german','Bratwurst roll',ellipse(160,180,115,64,gold)+path('M59 174 Q119 97 260 147 Q277 166 257 184 Q149 151 77 205 Q51 212 59 174Z',brown)+line('M83 177 Q105 148 133 170 T183 166 T233 161',gold,8))
add('german','Half-timbered house',rect(76,133,168,132,4,cream)+poly([(52,134),(160,46),(268,134)],red)+line('M94 137 V265 M160 137 V265 M226 137 V265 M76 185 H244 M76 225 H244 M94 137 L160 185 M226 137 L160 185',brown,8)+rect(135,206,50,59,5,dark)+rect(104,153,35,27,4,sky)+rect(181,153,35,27,4,sky),True)
add('german','Accordion',rect(51,91,67,141,10,red)+rect(202,91,67,141,10,dark)+rect(119,105,82,113,4,cream)+''.join(line(f'M{x} 109 V213',O,4) for x in range(127,200,12))+rect(60,105,43,111,5,white)+''.join(line(f'M62 {y} H101',O,4) for y in range(121,211,18))+dots([(222,120),(246,140),(222,164),(246,188),(222,210)],5,cream),True)
# Italy
add('italian','Pizza slice',pizza())
add('italian','Espresso',cup(white,brown)+steam())
add('italian','Gelato cone',poly([(100,170),(220,170),(160,281)],gold)+line('M117 191 L186 234 M140 253 L205 191',brown,5)+circle(160,94,53,pink)+circle(117,147,52,cream)+circle(202,147,52,green)+smile(160,95))
add('italian','Italian tricolor',path('M65 80 Q112 58 160 80 T255 80 L255 208 Q210 230 160 208 T65 208Z',white)+path('M65 80 Q96 66 128 73 L128 201 Q95 195 65 208Z',green)+path('M192 87 Q224 91 255 80 L255 208 Q224 221 192 216Z',red)+line('M65 68 V269',O,9))
add('italian','Venetian carnival mask',path('M41 105 Q105 58 160 100 Q215 58 279 105 Q281 187 220 212 Q190 218 160 180 Q130 218 100 212 Q39 187 41 105Z',plum)+ellipse(109,140,37,19,cream)+ellipse(211,140,37,19,cream)+path('M160 105 L177 143 L160 178 L143 143Z',gold)+stars(),True)
add('italian','Leaning Tower of Pisa', '<g transform="rotate(10 160 160)">'+rect(109,53,102,207,6,cream)+''.join(rect(99,y,122,13,4,brown) for y in [83,120,157,194,231])+''.join(path(f'M{x} {y+23} V{y+9} Q{x+10} {y-4} {x+20} {y+9} V{y+23}Z',sky,O,3) for y in [92,129,166,203] for x in [119,151,183])+'</g>'+ellipse(160,270,108,11,green),True)
# Spain
add('spanish','Paella pan',ellipse(160,186,113,69,dark)+ellipse(160,180,96,54,gold)+line('M49 167 L28 151 M271 167 L292 151',O,12)+dots([(110,165),(151,193),(210,169),(194,206)],12,red)+''.join(line(f'M{x} {y} l14 6',green,8) for x,y in [(91,192),(150,150),(195,180),(229,194)])+smile(160,170))
add('spanish','Churros and chocolate',cup(brown,dark)+''.join(rect(x,y,22,132,7,gold)+line(f'M{x+11} {y+8} V{y+118}',brown,3) for x,y in [(65,35),(93,21),(121,42)]))
add('spanish','Flamenco fan',fan(red)+dots([(95,115),(130,93),(160,85),(190,93),(225,115)],5,white))
add('spanish','Spanish red and gold colors',flagwaves([red,gold,red]))
add('spanish','Spanish guitar',path('M139 118 L139 35 L181 35 L181 118Z',brown)+path('M160 103 Q103 82 97 137 Q95 162 73 181 Q38 246 114 271 Q160 284 206 271 Q282 246 247 181 Q225 162 223 137 Q217 82 160 103Z',gold)+circle(160,174,29,brown)+rect(129,229,62,14,4,dark)+line('M149 48 V237 M160 48 V237 M171 48 V237',O,3),True)
add('spanish','Castanets',ellipse(105,177,61,73,brown)+ellipse(215,177,61,73,dark)+line('M68 130 Q105 98 142 130 M178 130 Q215 98 252 130',gold,6)+line('M105 104 Q73 41 136 66 Q158 80 105 104 M215 104 Q247 41 184 66 Q162 80 215 104',red,7)+stars(),True)
Path('catalog.json').write_text(json.dumps(c,ensure_ascii=False,separators=(',',':')))
print(len(c['collections']),len(c['items']),sum(not x['premium'] for x in c['items']))
