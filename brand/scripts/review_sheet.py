import subprocess
from PIL import Image, ImageDraw, ImageFont
W,H=2400,1400; S=Image.new('RGB',(W,H),'#F7F5ED'); d=ImageDraw.Draw(S)
F='/home/claude/m/mobile/assets/fonts/'
fb=ImageFont.truetype(F+'Inter_700Bold.ttf',40); fm=ImageFont.truetype(F+'Inter_500Medium.ttf',24); fs=ImageFont.truetype(F+'Inter_600SemiBold.ttf',20)
def svgimg(n,h=None,w=None):
    subprocess.run(['rsvg-convert']+(['-h',str(h)] if h else ['-w',str(w)])+[f'svg/{n}.svg','-o','/tmp/x.png'],check=True)
    return Image.open('/tmp/x.png').convert('RGBA')
def put(im,x,y): S.paste(im,(x,y),im)
L='#237A68'
d.text((60,40),'BimaVani — interim brand kit (traced from the approved board)',font=fb,fill='#123F3A')
d.text((60,100),'Owl vector-traced as a stand-in until the designer’s master SVGs arrive. Palette and Inter typography per guidelines.',font=fm,fill='#5C6B67')
put(svgimg('logo-horizontal',h=220),60,180); d.text((60,430),'PRIMARY · HORIZONTAL',font=fs,fill=L)
put(svgimg('logo-stacked',h=300),930,170); d.text((930,500),'STACKED',font=fs,fill=L)
put(svgimg('logo-monochrome',h=250),1310,190); d.text((1310,500),'MONOCHROME',font=fs,fill=L)
put(svgimg('logo-reversed-panel',h=300),1790,170); d.text((1790,500),'REVERSED',font=fs,fill=L)
put(svgimg('app-icon-rounded',w=240),60,590); 
d.rounded_rectangle((340,590,580,830),54,outline='#E7E3D7',width=3); put(svgimg('app-icon-light',w=240),340,590)
d.text((60,850),'APP ICON · DARK / LIGHT',font=fs,fill=L)
src=Image.open('native/adaptive-icon.png').convert('RGBA'); x=660
for px in (48,72,96,144):
    bg=Image.new('RGBA',(px,px),'#123F3A'); bg.alpha_composite(src.resize((px,px),Image.LANCZOS))
    m=Image.new('L',(px,px),0); ImageDraw.Draw(m).ellipse((0,0,px-1,px-1),fill=255); S.paste(bg,(x,790-px),m); x+=px+30
d.text((660,850),'LAUNCHER 48–144 PX',font=fs,fill=L)
for i,(n,h) in enumerate([('Deep Teal','#123F3A'),('Teal','#237A68'),('Mint','#A8E6D1'),('Ivory','#F7F5ED'),('Saffron','#D99A49')]):
    x=1200+i*230; d.rounded_rectangle((x,590,x+200,760),24,fill=h,outline='#E7E3D7',width=2); d.text((x,775),n,font=fs,fill='#123F3A'); d.text((x,805),h,font=fm,fill='#5C6B67')
d.text((60,930),'TYPOGRAPHY',font=fs,fill=L)
d.text((60,965),'Inter Bold — Insurance, made understandable.',font=ImageFont.truetype(F+'Inter_700Bold.ttf',44),fill='#123F3A')
d.text((60,1030),'Inter Regular — Every point is backed by your documents, with the page it is on.',font=ImageFont.truetype(F+'Inter_400Regular.ttf',28),fill='#1D2B29')
put(svgimg('waves-light',w=1000),1360,1000)
d.text((60,1110),'EVIDENCE LABELS',font=fs,fill=L)
x=60
for t,bg,fg in [('Confirmed wording','#E3F4EE','#123F3A'),('Interpretation','#E6EFF3','#2E5E78'),('Suggested action','#F8EBD9','#8A5A1C')]:
    tw=d.textlength(t,font=fs); d.rounded_rectangle((x,1150,x+tw+40,1192),21,fill=bg); d.text((x+20,1159),t,font=fs,fill=fg); x+=tw+70
d.text((60,1250),'Owl: onboarding, empty states, lock screen only. Icons: one rounded line set. Never stretch, rotate, recolour or add effects.',font=fm,fill='#5C6B67')
S.save('prev/brand-review.png')
