"""Build the fictional Cape Ember example with NumPy and SciPy.

All dimensions are in scene units, Y up. Bake light and visibility into
oriented Gaussian surfels. No photos, pre-trained models or EXIF input.
"""
import argparse
from math import ceil, cos, sin, tau
from pathlib import Path
from random import Random

import numpy as np
from scipy.ndimage import maximum_filter
from scipy.spatial import Voronoi
from scipy.spatial.transform import Rotation

rng = Random(5773)
noise = np.random.default_rng(5773)
patches = []
X, Y, Z = np.eye(3)
ivory, signal, slate = (232, 220, 192), (202, 53, 34), (39, 53, 64)
iron, oak, lamp = (38, 44, 48), (159, 105, 65), (255, 177, 78)
base = np.array([-1.52, 3.54, -.54])


def unit(p):
    return p / np.linalg.norm(p)


def sample(p, u, v, scales, color, lit=True, opacity=252):
    coords = np.atleast_2d(p)
    up = unit(u)
    normal = unit(np.cross(u, v))
    orient = Rotation.from_matrix(np.stack([up, np.cross(normal, up), normal], axis=1))
    quat = np.roll(orient.as_quat(), 1)
    fixed = np.r_[scales, color, opacity, quat, normal, float(lit)]
    patches.append(np.column_stack((coords, np.broadcast_to(fixed, (len(coords), len(fixed))))))


def face(a, u, v, color, step=.067, lit=True, triangle=False):
    w, h = np.linalg.norm(u), np.linalg.norm(v)
    if min(w, h) < .001:
        return
    m, n = max(1, round(w/step)), max(1, round(h/step))
    i, j = np.meshgrid((np.arange(m)+.5)/m, (np.arange(n)+.5)/n)
    st = np.column_stack((i.ravel(), j.ravel()))
    if triangle:
        st = st[st.sum(axis=1) <= 1.01]
    if len(st) == 0:
        return
    spots = a + st @ np.stack([u, v])
    sample(spots, u, v, [.76*w/m, .76*h/n, .18*min(w/m, h/n)], color, lit)


def bar(a, b, r, color, lit=True, opacity=252):
    u = b-a
    count = max(1, round(np.linalg.norm(u)/(r*1.7)))
    p = a + (np.arange(count)[:, None]+.5)/count * u
    sample(p, u, X if abs(unit(u)[0]) < .85 else Z,
           [.8*np.linalg.norm(u)/count, r, r], color, lit, opacity)


def block(c, w, h, d, color, step=.065):
    for u, v, axis in [(X*w, Y*h, Z*d), (Z*d, X*w, Y*h), (Y*h, Z*d, X*w)]:
        for side in [1, -1]:
            face(c + (side*axis - side*u - v)/2, side*u, v, color, step)


def ring(c, r, h, color, top=None, step=.05, lit=True):
    top = r if top is None else top
    n = max(10, round(tau*(r+top)*.5/step))
    m = max(1, round(np.hypot(h, r-top)/step))
    for k in range(n):
        a = tau*k/n
        radial = sin(a)*X+cos(a)*Z
        along = cos(a)*X-sin(a)*Z
        t = (np.arange(m)[:, None]+.5)/m
        sample(c+radial*r+t*(h*Y+(top-r)*radial), along, h*Y+(top-r)*radial,
               [.75*tau*(r+top)*.5/n, .76*np.hypot(h,r-top)/m, .16*step], color, lit)


def window(c, right, normal, w, h, light):
    for depth, scale, color in [(0,1.28,ivory),(.025,1.12,iron),(.045,1.,light)]:
        face(c+normal*depth-.5*scale*(right*w+Y*h), w*scale*right, h*scale*Y,
             color, .035, lit=depth < .045)
    p = c+normal*.067
    bar(p-right*w*.52,p+right*w*.52,.012,iron)
    bar(p-Y*h*.52,p+Y*h*.52,.013,iron)
    bar(p-Y*h*.65-right*w*.75,p-Y*h*.65+right*w*.75,.033,ivory)


def lighthouse():
    ring(base-.25*Y, 1.25, .49, (126, 119, 103), 1.2)
    ring(base+.21*Y, 1.18, .16, slate)
    for lo, hi, pigment in [(.34, 2.7, ivory), (2.7, 3.96, signal), (3.96, 5.66, ivory)]:
        ring(base+lo*Y, 1.08-.07*lo, hi-lo, pigment, 1.08-.07*hi, .046)
    for h, r, height, color in [(5.55,.74,.14,signal), (5.67,.83,.13,slate),
                                 (5.78,1.06,.15,iron), (5.91,1.07,.07,ivory),
                                 (5.97,.65,.27,signal), (6.21,.7,.075,iron),
                                 (7.04,.76,.12,iron), (7.15,.81,.09,signal)]:
        ring(base+Y*h,r,height,color,step=.035)
    for h, a in [(1.94,.03),(3.34,-.7),(4.75,.09),(1.96,2.57),(4.7,-2.98)]:
        normal = sin(a)*X+cos(a)*Z
        window(base+Y*h+normal*(1.095-.07*h), cos(a)*X-sin(a)*Z,
               normal, .21, .4, lamp if h>3 else (78,94,97))
    for i in range(24):
        a, b = tau*i/24, tau*(i+1)/24
        v = sin(a)*X+cos(a)*Z
        u = sin(b)*X+cos(b)*Z
        p, q = base+.99*v, base+.99*u
        bar(p+Y*5.91,p+Y*6.42,.018,iron)
        for h in [6.16,6.42]:
            bar(p+Y*h,q+Y*h,.018,iron)
        if i%2 == 0:
            bar(base+v*.64+Y*6.24,base+v*.64+Y*7.07,.023,iron)
            bar(base+v*.69+Y*5.26,p+Y*5.83,.04,slate)
    ring(base+Y*6.26,.57,.78,(255,204,97),step=.045,lit=False)
    ring(base+Y*6.48,.595,.31,(255,250,207),step=.04,lit=False)
    ring(base+Y*7.22,.8,.49,signal,.085,.038)
    bar(base+Y*7.65,base+Y*8.12,.035,iron)
    sample(base+Y*7.75,X,Y,[.112]*3,(216,156,77))
    for r, alpha in [(.55,116),(.9,68),(1.52,22)]:
        sample(base+Y*6.65,X,Y,[r,r*.75,r],(255,171,62),False,alpha)


def cottage(p, w, h, d, paint):
    block(p+h*Y*.5,w,h,d,paint)
    roof = .42*w
    for side in [-1,1]:
        front = p+h*Y+side*d*.5*Z
        face(front-w*.5*X, w*X, w*.5*X+Y*roof, paint, .05, triangle=True)
        face(front+w*.5*X,-w*X,-w*.5*X+Y*roof, paint, .05, triangle=True)
        ridge = p+(h+roof)*Y
        slope = side*X*(.5*w+.13)-(roof+.1)*Y
        face(ridge+Z*(d*.5+.12)*side,slope,-side*Z*(d+.24),slate,.05)
        bar(ridge+slope-Z*(d*.5+.12),ridge+slope+Z*(d*.5+.12),.034,iron)
        for z in np.arange(-d*.5,d*.5+.1,.23):
            bar(ridge+z*Z+.02*Y,ridge+slope+z*Z+.02*Y,.016,(79,95,100))
        for end in [-1,1]:
            a = ridge+end*Z*(d*.5+.12)
            bar(a,a+slope,.044,ivory)
            a = p+end*Z*d*.49+side*X*w*.5
            bar(a,a+Y*h,.051,ivory)
        for x in [-.25,.25]:
            window(p+side*Z*(d*.5+.025)+h*.56*Y+X*w*x,side*X,side*Z,.32,.44,lamp)
        for z in [-.24,.24]:
            window(p+side*X*(w*.5+.025)+h*.56*Y+Z*d*z,-side*Z,side*X,.3,.43,lamp)
    block(p+Y*(h+roof-.15)+Z*.52-X*.36,.28,.84,.3,(138,84,65))
    block(p+Y*(h+roof+.26)+Z*.52-X*.36,.35,.09,.39,iron)
    face(p+Z*(d*.5+.04)-.21*X,.42*X,.86*Y,slate,.04)


def ground(x,z):
    rise = 1.02 + 2.52*np.exp(-((x+1.67)**2/19+(z+.63)**2/12))
    rise += .96*np.exp(-((x-2.75)**2/8+(z+.32)**2/10))
    return rise - .072*z + .14*sin(2.1*x+z)*cos(z*2.7)


def cliff():
    # Split the coast into irregular basalt columns with inclined stone caps.
    centers = np.array([(x+rng.uniform(-.43,.43),z+rng.uniform(-.43,.43))
                        for x in np.arange(-9,10,.88) for z in np.arange(-7,8,.86)])
    cells = Voronoi(centers)
    for i,(x,z) in enumerate(centers):
        r = np.hypot(x/6.42,z/3.78)
        if r > 1 + .078*sin(x*2+z) + .045*cos(z*3):
            continue
        rim = np.clip((r-.66)*2.1,0,.9)
        y = ground(x,z) * (1-.61*rim) + rng.uniform(-.2,.13)
        if np.hypot(x-base[0],z-base[2]) < 1.8:
            y = base[1]+rng.uniform(-.19,.005)
        elif 1 < x < 3.75 and abs(z+.18) < 1.6:
            y = 2.57+rng.uniform(-.16,.02)
        if z > 1 and abs(x-2.37-.485*(z-1.12)) < .9:
            y = min(y, 2.27-.66*(z-1.12))
        middle = np.array([x,y,z])
        slope = rng.uniform(-.12,.12)*X + rng.uniform(-.13,.13)*Z
        corners = []
        for a,b in cells.vertices[cells.regions[cells.point_region[i]]]:
            p = np.array([a,y,b])
            corners.append(p+Y*((p-middle)@slope))
        stone = rng.choice([(89,92,92),(102,102,100),(126,121,109),(91,84,82),(80,84,93)])
        moss = rng.choice([(151,122,58),(158,122,55),(135,119,60),(99,110,61),(184,137,58)])
        for a,b in zip(corners,corners[1:]+corners[:1]):
            if np.cross(a-middle, b-middle)[1] < 0:
                a,b = b,a
            face(middle,a-middle,b-middle,moss if rim < .48 else stone,.088,triangle=True)
            outward = np.cross(b-a, Y)
            if outward @ (middle-a)>0:
                a,b = b,a
            face(b,a-b,-Y*(max(a[1],b[1])+.01),stone,.105)
            if rim < .48:
                bar(a,b,.047,moss)
        if rim < .52:
            for _ in range(29):
                q = middle + rng.uniform(-.38,.38)*X + rng.uniform(-.38,.38)*Z
                sample(q+Y*.047,Y,Z,[rng.uniform(.04,.144),.017,.022],moss)
        if rim > .5:
            for _ in range(7):
                p = middle * rng.uniform(1.01,1.12) + rng.uniform(-.7,.7)*Z
                p[1] = .065
                a = rng.uniform(.11,.41)
                sample(p, X+rng.uniform(-.5,.5)*Y,Z,[a,a*.87,a*.74],stone)



def fir(p, height):
    bar(p,p+height*Y,.055,(82,63,46))
    for i in range(114):
        t = .18 + i/140
        a = i*2.39
        reach = height*(1.03-t)**.86*rng.uniform(.13,.27)
        along = sin(a)*X+cos(a)*Z
        b = p+height*t*Y
        green = rng.choice([(43,76,56),(55,78,51),(52,88,67),(70,91,52)])
        thickness = min(.048, .009+reach*.091)
        green = np.array(green) * (.77+.3*t+.23*sin(i*.1))
        sample(b+reach*(.45*along-.25*Y),along-.52*Y,Y,[reach*.34,thickness,thickness],green)
        for _ in range(3):
            where = rng.uniform(.38,1.04)
            q = b + reach * where * (along-.48*Y) + Y * rng.uniform(-.024,.025)
            sample(q,along+Y*rng.uniform(-.35,1.23),Y,[thickness*1.55,thickness*.59,thickness*.79],green)


def pier():
    landing = np.array([2.37,2.66,1.12])
    end = np.array([3.87,.52,4.22])
    normal = unit(np.cross(end-landing,Y))
    for a,b,steps in [(landing,end,24), (end,end+Z*2.3,15)]:
        for side in [-1,1]:
            shift = side*.45*(normal if steps==24 else -X)
            bar(a+shift-Y*.105,b+shift-Y*.105,.066,(93,68,53))
            if steps == 24:
                bar(a+shift+Y*.49,b+shift+Y*.49,.023,oak)
            for t in np.linspace(.02,.98,6 if steps==24 else 4):
                c = a+(b-a)*t+shift
                bar(c-Y*(c[1]-.02),c+Y*(.5 if steps==24 else .23),.046,oak)
        for j in range(steps):
            c = a + (b-a)*(j+.5)/steps
            plank = np.array(oak)*rng.uniform(.78,1.08)
            edge = .125*unit((b-a) * [1,0,1])
            face(c-shift*1.09-edge*.5,shift*2.18,edge,plank,.033)
            face(c-shift*1.09+edge*.5,shift*2.18,-Y*(.081 if steps==24 else .066),plank*.58,.031)


def sloop(p):
    for i in range(16):
        x = (i-7.5)/8
        width = .34*(1-x*x)**.6
        c = p + X*x+Y*.095*x*x
        bar(c-Z*width,c+Z*width,.036,(114,55,37))
        for side in [-1,1]:
            sample(c+side*Z*width,X,Y,[.095,.071,.029],ivory)
            sample(c+side*Z*width-Y*.092,X,Y,[.085,.048,.026],signal)
    bar(p,p+Y*2.18,.022,oak)
    for side in [-1,1]:
        a = p+.33*Y+.075*X*side
        face(a,side*X*.83,Y*(1.81 if side<0 else 1.44),ivory if side<0 else signal,.026,triangle=True)
        bar(a+side*X*.83,a+Y*(1.81 if side<0 else 1.44),.012,oak)
    for i in range(70):
        q = p + X*rng.uniform(-1.4,1.4) + Z*rng.choice([-1,1])*rng.uniform(.23,.58)
        q[1] = .021
        sample(q,X,Z,[.16,.021,.013],(195,223,218),False,74)


def scenery():
    for _ in range(7400):
        a = rng.random()*tau
        v = sin(a)*X+cos(a)*Z
        r = 1.11+.062*sin(7*a)+.05*cos(12*a)+rng.expovariate(7)
        q = r*v*[6.45,1,3.95]
        q[1] = rng.uniform(.015,.079)
        hue = rng.choice([(211,227,218),(153,191,179),(88,154,160)])
        sample(q,cos(a)*X-sin(a)*Z,v,[rng.uniform(.059,.22),.023,.009],hue,False,rng.randrange(10,69))
    flock = [(2.,4.9,-3.2),(2.9,4.65,-3.),(3.54,5.3,-3.58),
             (4.23,4.19,-2.13),(4.29,5.8,-4.1)]
    for x,y,z in flock:
        p = base + X*x+Y*y+Z*z
        roll = rng.uniform(-.62,.62)
        along = cos(roll)*X+sin(roll)*Y
        sample(p,Z,X,[.057,.021,.012],slate)
        for side in [-1,1]:
            tip = p+along*side*.108+Y*rng.uniform(.027,.082)
            bar(p,tip,.011,slate)
            bar(tip,tip+along*side*.134-Y*.025,.008,slate)


def bake(path):
    rows = np.vstack(patches)
    positions, normals = rows[:,:3], rows[:,14:17]
    color, opacity = rows[:,6:9], rows[:,9]
    sun = unit(np.array([-.68,.41,-.74]))
    u = unit(np.cross(sun,Y))
    v = np.cross(u,sun)
    x,y = np.clip((positions @ np.stack([u,v]).T * 63 + 850).astype(int),0,1699).T
    z = positions @ sun
    depth = np.full((1700,1700),-100.)
    lit = rows[:,17]>0
    np.maximum.at(depth, (x[lit],y[lit]),z[lit])
    visible = (maximum_filter(depth,5)[x,y] < z+.137).astype(float)
    direct = np.maximum(0,normals @ sun)*visible
    # Warm key, cool hemispherical fill and bounce from the water.
    sky = .5 + normals[:,1:2]*.5
    ambient = [.325,.375,.46] + sky*[.32,.32,.3]
    light = ambient + direct[:,None]*[.84,.53,.21] + visible[:,None]*[.073,.044,.016]
    glow = np.linalg.norm((positions-(base+Y*6.67))*[1,1.34,1],axis=1)
    color[lit] *= light[lit]
    color[lit] += np.exp(-glow[lit,None]**2/1.86)*[145,72,13]
    color[lit] += noise.normal(0,5,(lit.sum(),1))
    records = np.empty((len(rows),32),dtype=np.uint8)
    records[:,:24] = rows[:,:6].astype('<f4').view('u1')
    records[:,24:27] = np.clip(color+.5,0,255).astype('u1')
    records[:,27] = opacity
    records[:,28:] = np.clip(np.rint(rows[:,10:14]*127+128),1,255).astype('u1')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(records.tobytes())
    print(f'{path}: {len(rows):,} splats, {records.nbytes:,} bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    args = parser.parse_args()
    cliff()
    lighthouse()
    cottage(np.array([2.23,2.48,-.01]), 2.03,1.38,2.15,signal)
    cottage(np.array([4.01,1.88,-1.05]), 1.16,1.04,1.32,ivory)
    for _ in range(38):
        x = rng.uniform(-5.65,-2.76)
        z = rng.uniform(-2.4,1.34)
        if np.hypot(x/6.,z/3.5) < .95:
            fir(x*X+z*Z+Y*(ground(x,z)-.65), rng.uniform(1.65,3.82))
    for x,z in [(4.,.16),(4.69,-.14),(2.1,-1.73),(1.01,-1.64),(.07,-2.34),(-.4,1.26)]:
        fir(x*X+z*Z+Y*(ground(x,z)-.52),rng.uniform(1.78,2.99))
    pier()
    sloop(np.array([-5.76,.136,4.67]))
    scenery()
    bake(args.output)
