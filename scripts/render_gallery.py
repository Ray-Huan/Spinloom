"""Render the three original tidal gallery panoramas with Blender 4.5 / bpy.

Everything, including the pigments, mountain ridges and the two sculptures,
is built here. The script takes no external art or environment maps.
"""
import argparse
from math import atan2, cos, pi, radians, sin, tan, tau
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('output', type=Path)
parser.add_argument('--width', type=int, default=4096)
parser.add_argument('--samples', type=int, default=48)
parser.add_argument('--gpu', action='store_true', help='Use an OptiX device')
parser.add_argument('--proof', action='store_true', help='Show only the initial view')
parser.add_argument('--sun', type=float, default=128)
parser.add_argument('--elevation', type=float, default=25)
parser.add_argument('--exposure', type=float, default=-1.28)
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
rng = Random(725)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = args.samples
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = .035
scene.cycles.adaptive_min_samples = min(args.samples,6)
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 7
scene.cycles.sample_clamp_indirect = 9
scene.cycles.transparent_max_bounces = 7
scene.render.resolution_percentage = 100
scene.render.resolution_x = args.width
scene.render.resolution_y = round(args.width*(.6 if args.proof else .5))
scene.render.use_persistent_data = True
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.image_settings.quality = 92
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.view_settings.exposure = args.exposure
if args.gpu:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'OPTIX'
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == 'OPTIX'
    if not any(d.use for d in prefs.devices):
        raise RuntimeError('No OptiX device. Run without --gpu to use the CPU.')
    scene.cycles.device = 'GPU'
    scene.cycles.denoiser = 'OPTIX'

world = scene.world = bpy.data.worlds.new('Afternoon')
world.use_nodes = True
sky = world.node_tree.nodes.new('ShaderNodeTexSky')
sky.sky_type = 'NISHITA'
sky.sun_disc = True
sky.sun_size = radians(.81)
sky.sun_elevation = radians(args.elevation)
sky.sun_rotation = radians(args.sun)
sky.air_density = 1
sky.dust_density = .61
sky.ozone_density = 1.12
background = world.node_tree.nodes['Background']
background.inputs['Strength'].default_value = .21
world.node_tree.links.new(sky.outputs[0],background.inputs['Color'])


def finish(name, rgb, rough=.65, metal=0, grain=0, bump=.004, stretch=(1,1,1)):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb,1)
    mat.use_nodes = True
    nodes,link = mat.node_tree.nodes,mat.node_tree.links.new
    shader = nodes['Principled BSDF']
    shader.inputs['Base Color'].default_value = (*rgb,1)
    shader.inputs['Roughness'].default_value = rough
    shader.inputs['Metallic'].default_value = metal
    if grain:
        geo = nodes.new('ShaderNodeNewGeometry')
        uv = nodes.new('ShaderNodeVectorMath')
        uv.operation = 'MULTIPLY'
        uv.inputs[1].default_value = stretch
        link(geo.outputs['Position'],uv.inputs[0])
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = grain
        noise.inputs['Detail'].default_value = 6
        noise.inputs['Roughness'].default_value = .68
        link(uv.outputs[0],noise.inputs[0])
        tint = nodes.new('ShaderNodeValToRGB')
        for k,stop in enumerate(tint.color_ramp.elements):
            stop.position = .28+k*.43
            stop.color = (*[min(1,v*(.62+k*.68)) for v in rgb],1)
        link(noise.outputs['Fac'],tint.inputs[0])
        link(tint.outputs['Color'],shader.inputs['Base Color'])
        normal = nodes.new('ShaderNodeBump')
        normal.inputs['Strength'].default_value = .52
        normal.inputs['Distance'].default_value = bump
        link(noise.outputs['Fac'],normal.inputs['Height'])
        link(normal.outputs[0],shader.inputs['Normal'])
    return mat


def mesh(name,vertices,faces,mat,bevel=0,smooth=False):
    geo = bpy.data.meshes.new(name)
    geo.from_pydata(vertices,[],faces)
    geo.update()
    geo.materials.append(mat)
    obj = bpy.data.objects.new(name,geo)
    scene.collection.objects.link(obj)
    if bevel:
        edge = obj.modifiers.new('Soft edges','BEVEL')
        edge.width = bevel
        edge.segments = 3
        edge.harden_normals = True
    if smooth:
        for face in geo.polygons:
            face.use_smooth = True
    return obj


def box(x,y,z,w,d,h,mat,edge=.008):
    points = [(x+i*w*.5,y+j*d*.5,z+k*h)
              for k in (0,1) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]]
    faces = [(0,3,2,1),(4,5,6,7)]
    faces.extend((i,(i+1)%4,(i+1)%4+4,i+4) for i in range(4))
    return mesh(mat.name,points,faces,mat,edge)


def cylinder(x,y,z,r,h,mat,steps=64):
    vertices = [(x+r*cos(tau*i/steps),y+r*sin(tau*i/steps),z+k*h)
                for k in range(2) for i in range(steps)]
    faces = [tuple(reversed(range(steps))),tuple(range(steps,2*steps))]
    for i in range(steps):
        j=(i+1)%steps
        faces.append((i,j,j+steps,i+steps))
    return mesh(mat.name,vertices,faces,mat,.011)


def strip(points,r,mat):
    shape = bpy.data.curves.new(mat.name,'CURVE')
    shape.dimensions = '3D'
    shape.bevel_depth = r
    shape.bevel_resolution = 3
    shape.use_fill_caps = True
    line = shape.splines.new('POLY')
    if (Vector(points[0])-Vector(points[-1])).length<.001:
        line.use_cyclic_u=True
        points=points[:-1]
    line.points.add(len(points)-1)
    for p,co in zip(line.points,points):
        p.co=(*co,1)
    obj = bpy.data.objects.new(mat.name,shape)
    obj.data.materials.append(mat)
    scene.collection.objects.link(obj)


pale = finish('Limestone',(.6,.52,.407),grain=4.5,stretch=(1,1,4))
white = finish('Plaster',(.84,.812,.74),grain=6)
dark = finish('Basalt',(.049,.061,.059),grain=14)
metal = finish('Graphite',(.055,.068,.072),.28,.72)
steel = finish('Brushed aluminium',(.6,.61,.59),.31,.86)
bronze = finish('Oxidised bronze',(.12,.278,.231),.34,.58,5)
brass = finish('Brass',(.7,.353,.103),.28,.85)
lacquer = finish('Vermilion',(.61,.048,.015),.221,.34)
walnut = finish('Walnut',(.217,.089,.026),.46,.03,1.61,.002,(1.2,24,19))
cedar = finish('Cedar',(.29,.126,.047),.53,.01,1.4,.002,(22,23,.7))
pool = finish('Reflection basin',(.017,.10,.095),.088,.54,2.4,.022,(1,2,1))
sea = finish('Sea',(.008,.072,.101),.16,.49,.76,.19,(.43,2.9,.2))
slabs = [finish('Paving '+str(i),(.485*i,.432*i,.362*i),.45,.04,6.1,.003,(1,2,3))
         for i in (.95,.986,1,1.07)]

# The central opening is just large enough to frame the sculpture from the
# entrance. Long joins in the limestone run towards the water.
box(0,0,-1.88,26.4,23.9,1.7,dark)
box(0,0,-.23,26.38,23.9,.14,pale)
for x in range(-11,11):
    for y in range(-10,10):
        if -4<=x<4 and -4<=y<4:
            continue
        box((x+.5)*1.2,(y+.5)*1.2,-.104,1.191,1.191,.104,rng.choice(slabs),.005)
box(0,0,-.082,9.57,9.57,.057,pool)
for s in [-1,1]:
    box(0,s*4.767,-.095,9.59,.052,.125,metal)
    box(s*4.768,0,-.095,.049,9.59,.125,metal)
box(0,0,-.032,2.28,2.28,.33,dark)
box(0,0,.29,2.07,2.07,.13,pale)

# A thick, twisted continuous ribbon. Interpolate a moving frame by
# differentiating the spine instead of flattening a torus.
def loop(t):
    return Vector((2.07*cos(t)+.21*sin(2*t),.63*sin(2*t)-.46*cos(t),2.41+1.67*sin(t)+.18*cos(2*t+.36)))

n,m = 208,28
v,f = [],[]
for i in range(n):
    t=tau*i/n
    center=loop(t)
    tangent=(loop(t+.003)-loop(t-.003)).normalized()
    out=tangent.cross(Vector((0,1,0))).normalized()
    normal=tangent.cross(out)
    turn=1.28*sin(2*t+.31)+.12
    for j in range(m):
        u=tau*j/m
        a=(.46+.118*cos(t+.19))*cos(u)
        b=.134*sin(u)
        v.append(center+out*(a*cos(turn)-b*sin(turn))+normal*(a*sin(turn)+b*cos(turn)))
        x=i*m+j
        y=i*m+(j+1)%m
        f.append((x,y,(y+m)%(n*m),(x+m)%(n*m)))
offset=.402-min(p.z for p in v)
for p in v:
    p.z+=offset
mesh('Current',v,f,lacquer,smooth=True)

# Heavy canopy, recessed soffits, travertine walls and a round sea window.
box(-8.7,.45,5.85,7.8,19.5,.83,pale)
box(.2,-8.45,5.85,10,4.5,.83,pale)
box(5.78,-4,5.85,1.2,13.4,.83,pale)
box(-.01,6.8,5.85,9.62,1.51,.83,pale)
box(-11.55,-1.36,-.2,.55,18.7,6.05,pale)
box(0,-10.5,0,23.4,.41,6.01,pale)
box(9.87,-9.32,0,3.74,2.7,5.02,pale)
box(0,-10.06,0,13.7,.47,5.85,dark)
for i in range(88):
    box(-6.65+i*.153,-9.78,0,.09,.15,5.86,cedar,.006)
for x,y,w,d in [(-4.88,-6.8,.61,2.06),(-4.88,6.78,.61,1.51),(5.14,-6.65,.95,2.51),
                (5.14,6.81,.74,1.5),(5.81,1.6,.34,1.31),(-11.53,-9.5,.7,2)]:
    box(x,y,0,w,d,5.85,pale)
for k in range(21):
    box(-7.97,-8.22+.73*k,5.69,6.78,.105,.16,walnut)
for s in (-1,1):
    for j in range(7):
        box(s*(4.68-.25*j),-8.02,.16,.15,1.02,.37,dark)
    box(s*3.91,-8.02,.51,2.23,1.16,.16,walnut,.034)

# A hollow ring built directly from two matching rectangular perimeters.
def oculus(x,y,z,half,radius):
    n=160
    points,faces=[],[]
    for k in range(n):
        angle=tau*k/n
        a,c=cos(angle),sin(angle)
        reach=half/max(abs(a),abs(c))
        for depth in [-.35,.35]:
            for r in [radius,reach]:
                points.append((x+a*r,y+depth,z+c*r))
        a,b=4*k,4*((k+1)%n)
        faces.extend([(a,a+1,b+1,b),(a+2,b+2,b+3,a+3),
                      (a+2,a,b,b+2),(a+1,a+3,b+3,b+1)])
    mesh('Oculus',points,faces,pale,.018)


oculus(-8.22,6.38,2.94,2.94,2.23)
box(-11.28,6.38,0,.32,.7,5.88,pale)
box(-5.28,6.38,0,.56,.7,5.88,pale)
box(-9.5,-1.1,0,.55,2.87,.29,dark)
for i in range(7):
    box(-9.95+i*.15,-1.1,.29,.147,3.52,.14,walnut)
for i in range(15):
    box(-4.88,-6.1+i*.34,0,.45,.083,5.85,cedar)
box(-8.56,5.55,0,4.06,.73,.38,pale)
for i in range(21):
    box(-.28+i*.25,-7.82,5.73,.16,2.54,.15,cedar)

# Open terrace. A second work in verdigris and brass looks out to sea.
for i in range(27):
    box(12.33-i*.22,-1,.03,.21,9.46,.041,walnut)
box(10.24,-3.82,.08,4.25,.3,3.8,pale)
for j in range(11):
    box(9.42+.16*j,-3.52,.13,.064,.45,3.75,cedar)
for x in (9.17,12.22):
    box(x,-3.6,3.83,.127,6.8,.21,metal)
    box(x,-.18,.083,.123,.123,3.88,metal)
for i in range(26):
    box(10.67,-6.4+.245*i,4.03,3.58,.137,.21,walnut)
for i in range(2):
    box(8.23+i*3.17,-1.08,.072,.21,1.22,.38,dark)
box(9.8,-1.08,.45,3.78,1.3,.156,walnut)
cylinder(10.47,6.37,0,1.43,.27,pale)
cylinder(10.47,6.37,.25,1.1,.35,dark)
for x,y,z,r,h,a,mat in [(10.18,6.03,2.06,1.55,.162,-.98,bronze),(10.99,6.43,1.92,1.29,.083,.255,brass)]:
    points=[(x+r*cos(tau*j/171)*cos(a),y+r*cos(tau*j/171)*sin(a),z+r*sin(tau*j/171)) for j in range(172)]
    strip(points,h,mat)
# Seaward steps and a low stone seat at the end of the wharf.
for j in range(6):
    box(.23,12.23+j*.43,-1.83,16.0-j*.22,.459,1.68-j*.183,pale)
for s in [-1,1]:
    for y in (8.57,10.44):
        box(6.25*s,y,0,.61,.3,.414,dark)
    box(6.25*s,9.45,.414,.76,3,.126,walnut)
for x in [-12.75,12.8]:
    for j in range(12):
        box(x,-11.76+2.1*j,-.12,.069,.07,1.14,metal)
    for z in (.36,1.03):
        box(x,0,z,.068,23.72,.056,metal)

# Open sea and low, irregular islands.
box(0,0,-1.42,950,950,.08,sea,0)
for layer in range(3):
    color=[(.014,.043,.028),(.048,.097,.102),(.096,.162,.217)][layer]
    rock=finish('Distant coast',color,.91,grain=.19,bump=.64)
    shaders=rock.node_tree.nodes
    links=rock.node_tree.links
    mist=shaders.new('ShaderNodeEmission')
    mist.inputs['Color'].default_value=(.72,1.12,1.38,1)
    fade=shaders.new('ShaderNodeMixShader')
    fade.inputs[0].default_value=(.16,.39,.63)[layer]
    links.new(shaders['Principled BSDF'].outputs[0],fade.inputs[1])
    links.new(mist.outputs[0],fade.inputs[2])
    links.new(fade.outputs[0],shaders['Material Output'].inputs[0])
    for index in range(8):
        theta=(index+.24*layer)*tau/8+rng.uniform(-.34,.34)
        radius=121+layer*82+rng.uniform(-31,31)
        base=Vector((radius*sin(theta),radius*cos(theta),-2.37))
        width=rng.uniform(.21,.49)*radius
        height=radius*rng.uniform(.022,.059)+layer*1.97
        depth=rng.uniform(11,26)
        verts,faces=[],[]
        for i in range(68):
            t=i/67
            rim=sin(t*pi)**.65
            pct=.78+.19*sin(13*t+index)+.17*cos(18*t+index)+.13*sin(37*t)+.18*rng.random()
            for j in range(18):
                u=j/17
                lateral=width*(2*t-1)
                front=depth*(u*2-1)+rng.random()*2
                vertical=height*rim*sin(pi*u)**.68*pct*rng.uniform(.84,1.12)
                verts.append(base+Vector((cos(theta)*lateral+sin(theta)*front,
                             -sin(theta)*lateral+cos(theta)*front,vertical)))
                if i*j:
                    k=i*18+j
                    faces.append((k-19,k-1,k,k-18))
        mesh('Island',verts,faces,rock,smooth=True)

# Three small sailboats also act as scale cues for the open water.
for x,y,size in [(-8,57,.87),(24,76,.73),(54,52,.83)]:
    z=-1.38
    box(x,y,z-.07,4.2*size,1.19*size,.45*size,dark,.18)
    box(x,y,z+.33*size,4.54*size,1.23*size,.15*size,white,.065)
    strip([(x,y,z),(x,y,z+6*size)],.038,metal)
    for sign in (-1,1):
        sail=[(x+.08*sign,y,z+size*.83),(x+sign*size*1.88,y,z+size),
              (x+.08*sign,y,z+size*(5.7 if sign>0 else 4.81))]
        mesh('Sail',sail,[(0,1,2)],white)

views={
    'pool':((.37,-7.31,1.56),(0,0,1.86),59),
    'window':((-7.76,1.46,1.46),(-8.12,6.38,2.42),67),
    'deck':((7.89,2.22,1.62),(10.37,6.17,1.84),58)
}
bpy.ops.object.camera_add()
camera=scene.camera=bpy.context.object
camera.data.clip_end=950
camera.data.sensor_fit='VERTICAL'
camera.data.sensor_height=24
if not args.proof:
    camera.data.type='PANO'
    camera.data.panorama_type='EQUIRECTANGULAR'
for name,(eye,look,fov) in views.items():
    camera.location=eye
    towards=Vector(look)
    if not args.proof:
        towards.z=eye[2]
    camera.rotation_euler=(towards-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.lens=12/tan(radians(fov/2))
    scene.render.filepath=str((args.output/(name+'.jpg')).resolve())
    bpy.ops.render.render(write_still=True)
