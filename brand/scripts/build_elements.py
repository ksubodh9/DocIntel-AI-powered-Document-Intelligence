"""Brand elements: layered hill waves as on the board (Brand Elements panel)."""
import os
OUT='/home/claude/brand/out/svg'
def waves(name, layers, w=1200, h=260):
    paths=[]
    for (fill, op, y0, a, b) in layers:
        d=(f'M0 {y0} C {w*0.25} {y0-a} {w*0.45} {y0+b} {w*0.7} {y0-a*0.4} '
           f'S {w*0.95} {y0-a*0.9} {w} {y0-a*0.6} L {w} {h} L 0 {h} Z')
        paths.append(f'<path d="{d}" fill="{fill}" fill-opacity="{op}"/>')
    open(f'{OUT}/{name}.svg','w').write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">{"".join(paths)}</svg>\n')
waves('waves-light', [('#A8E6D1',0.45,150,120,60), ('#A8E6D1',0.8,195,90,45), ('#237A68',0.18,232,60,30)])
waves('waves-dark',  [('#237A68',0.9,150,120,60), ('#A8E6D1',0.35,195,90,45), ('#A8E6D1',0.7,232,60,30)])
