"""Generate the original single-camera calibration clip and optional SI ground truth.

Run with Python, NumPy, Pillow and FFmpeg. Example:
    python3 tests/generate-video-demo.py --truth /tmp/video-truth.json
"""
import argparse
import json
import math
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT, FPS, LAST = 1280, 720, 60, 48
R, L, W, NET = .02, 1.37, .7625, .1525
EYE, AIM, FOCAL = np.array([-3.3, -1.65, 1.86]), np.array([0, 0, -.02]), 1150
AA = 2


def unit(v):
    return v / np.linalg.norm(v)


forward = unit(AIM - EYE)
right = unit(np.cross(forward, [0, 0, 1]))
camera = np.array([right, np.cross(forward, right), forward])


def project(p):
    x, y, z = camera @ (np.array(p) - EYE)
    return np.array([WIDTH / 2 + FOCAL*x/z, HEIGHT / 2 + FOCAL*y/z])


corners = [[-L,W,0], [-L,-W,0], [L,-W,0], [L,W,0]]


def render_table():
    img = Image.new('RGB', (WIDTH*AA, HEIGHT*AA))
    draw = ImageDraw.Draw(img)
    for y in range(HEIGHT*AA):
        u = y/(HEIGHT*AA)
        color = tuple(round(a + u*(b-a)) for a,b in zip((43,40,39), (82,70,60)))
        draw.line((0,y,WIDTH*AA,y), fill=color)

    def projected(points):
        return [tuple(AA * project(p)) for p in points]

    def poly(points, color):
        draw.polygon(projected(points), fill=color)

    def line(points, color, size=1):
        draw.line(projected(points), fill=color, width=max(1,round(size*AA)))

    for x in range(-3,6):
        line([(x,-2,-.761),(x,4,-.761)], '#5b5048')
    for y in range(-3,6):
        line([(-2,y,-.761),(5,y,-.761)], '#5b5048')
    for x in [.98,-.98]:
        for y in [.58,-.58]:
            line([(x,y,-.03),(x,y,-.76)], '#2d302f', 9)
            line([(x,y,-.03),(x,y,-.73)], '#777873', 3)
        line([(x,-.58,-.45),(x,.58,-.45)], '#414340', 6)
    poly([[-L,W,-.047],[-L,-W,-.047],[-L,-W,0],[-L,W,0]], '#464847')
    poly([[-L,-W,-.047],[L,-W,-.047],[L,-W,0],[-L,-W,0]], '#454746')
    poly(corners, '#e2e3d9')
    poly([[-L+.02,W-.02,0],[-L+.02,-W+.02,0],[L-.02,-W+.02,0],[L-.02,W-.02,0]], '#1e6987')
    poly([[-L, .0015,0],[-L,-.0015,0],[L,-.0015,0],[L,.0015,0]], '#d1d9d6')
    for y in np.arange(-W-NET,W+NET,.025):
        line([[0,y,0],[0,y,NET]], '#536264', .7)
    for z in np.arange(0,NET,.025):
        line([[0,-W-NET,z],[0,W+NET,z]], '#536264', .7)
    for y in [-W-NET,W+NET]:
        line([[0,y,-.035],[0,y,NET+.003]], '#40494a', 3)
    line([[0,-W-NET,NET],[0,W+NET,NET]], '#e0e5df', 2)
    return img


# Independent no-spin trajectory generation: constant C_D, gravity, still air.
def rate(s):
    v = s[3:]
    drag = .5 * 1.20 * .52 * math.pi * R**2 / .0027
    return np.r_[v, [0.,0.,-9.80665] - drag*np.linalg.norm(v)*v]


def flight(vz):
    s = np.array([-1.13,.22,.22,3.05,-.55,vz])
    dt = 1/(FPS*4)
    states = [s]
    for i in range(LAST*4):
        k1 = rate(s)
        k2 = rate(s+dt*k1/2)
        k3 = rate(s+dt*k2/2)
        s = s + dt*(k1+2*k2+2*k3+rate(s+dt*k3))/6
        if i%4==3:
            states.append(s)
    return states


def sample_ball(img, p):
    # Exact projected sphere silhouette. The apparent ellipse centre differs
    # slightly from the projection of its 3-D centre off the optical axis.
    x,y,z = camera @ (p-EYE)
    a = z*z-R*R
    center = np.array([WIDTH/2+FOCAL*x*z/a, HEIGHT/2+FOCAL*y*z/a])
    minor = FOCAL*R/math.sqrt(a)
    major = minor*math.sqrt(1+(x*x+y*y)/a)
    orient = math.atan2(y,x)
    ex = np.array([math.cos(orient), math.sin(orient)])
    ey = np.array([-ex[1],ex[0]])
    points = [tuple(AA*(center+major*math.cos(phi)*ex+minor*math.sin(phi)*ey))
              for phi in np.linspace(0,2*math.pi,64,endpoint=False)]
    ImageDraw.Draw(img).polygon(points, fill='#f5a242')
    return 2*math.sqrt(minor*major)


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--output', type=Path, default=ROOT/'dist/videos/video-calibration.mp4')
    args.add_argument('--truth', type=Path)
    args.add_argument('--ffmpeg', default='ffmpeg')
    opt = args.parse_args()
    low, high = 2., 6.
    for _ in range(35):
        mid = (low+high)/2
        if flight(mid)[-1][2] > R:
            high = mid
        else:
            low = mid
    truth = {'width':WIDTH,'height':HEIGHT,'fps':FPS,'focalPx':FOCAL,'camera':EYE.tolist(),
             'corners':[project(c).tolist() for c in corners], 'netTop':project([0,0,NET]).tolist(),
             'ballRadiusM':R,'spinRadPerS':[0,0,0],'bounceTimeS':LAST/FPS,'frames':[]}
    table = render_table()
    cmd = [opt.ffmpeg,'-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
           '-s',f'{WIDTH}x{HEIGHT}','-r',str(FPS),'-i','pipe:0','-an','-c:v','libx264',
           '-preset','medium','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',str(opt.output)]
    proc = subprocess.Popen(cmd,stdin=subprocess.PIPE)
    for i,s in enumerate(flight((low+high)/2)):
        img=table.copy()
        diameter=sample_ball(img,s[:3])
        truth['frames'].append({'t':i/FPS,'p':s[:3].tolist(),'v':s[3:].tolist(),
                                'uv':project(s[:3]).tolist(),'diameterPx':diameter})
        proc.stdin.write(img.resize((WIDTH,HEIGHT),getattr(Image,'Resampling',Image).LANCZOS).tobytes())
    proc.stdin.close()
    if proc.wait():
        raise RuntimeError('FFmpeg could not encode the fixture')
    if opt.truth:
        opt.truth.write_text(json.dumps(truth,indent=2)+'\n',encoding='utf-8')


if __name__=='__main__':
    main()
