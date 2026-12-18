"""Photograph two original miniature buildings in Blender. No geometry is sent to COLMAP."""
import argparse
import json
from math import cos, pi, sin, radians
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector

cli = argparse.ArgumentParser(description=__doc__)
cli.add_argument("output", type=Path)
cli.add_argument("building", choices=("library", "observatory"))
cli.add_argument("--gpu", action="store_true", help="Use an OptiX device")
cli.add_argument("--one", type=int, help="Preview one frame")
cli.add_argument("--samples", type=int, default=8)
args = cli.parse_args()
folder = args.output.resolve() / args.building
folder.mkdir(parents=True, exist_ok=True)
rng = Random(421)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.world = bpy.data.worlds.new("Morning")
scene.world.use_nodes = True
bg = scene.world.node_tree.nodes.get("Background")
bg.inputs["Color"].default_value = (.76, .85, .96, 1.)
bg.inputs["Strength"].default_value = .92
scene.render.engine = "CYCLES"
scene.cycles.samples = args.samples
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 3
scene.render.use_persistent_data = True
scene.render.resolution_x = 1024
scene.render.resolution_y = 824
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
if args.gpu:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "OPTIX"
    scene.cycles.device = "GPU"


def pigment(name, rgb, factor=.23, frequency=34):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .86
    coords = nodes.new("ShaderNodeTexCoord")
    grain = nodes.new("ShaderNodeTexNoise")
    grain.noise_dimensions = '4D'
    shift = nodes.new("ShaderNodeMath")
    shift.operation = 'MULTIPLY'
    shift.inputs[1].default_value = 23.
    link(nodes.new("ShaderNodeObjectInfo").outputs["Random"], shift.inputs[0])
    link(shift.outputs[0], grain.inputs["W"])
    grain.inputs["Scale"].default_value = frequency
    grain.inputs["Detail"].default_value = 3.
    palette = nodes.new("ShaderNodeValToRGB")
    for stop, value, weight in zip(palette.color_ramp.elements, (.32, .68), (1-factor,1+factor)):
        stop.position = value
        stop.color = (*(tone*weight for tone in rgb), 1.)
    link(coords.outputs["Generated"], grain.inputs["Vector"])
    link(grain.outputs["Fac"], palette.inputs["Fac"])
    link(palette.outputs["Color"], shader.inputs["Base Color"])
    return mat


stone = pigment("Limestone", (.77, .625, .43), .3)
trim = pigment("Warm white", (.97, .89, .70))
shale = pigment("Shale", (.255, .198, .178), .52)
wall = pigment("Terra cotta", (.48, .136, .064), .58, 52)
accent = pigment("Fired clay", (.65, .231, .111), .37)
copper = pigment("Patinated copper", (.038, .203, .196), .55, 28)
seam = pigment("Teal", (.086, .30, .246))
ink = pigment("Iron", (.017, .045, .069))
brass = pigment("Ochre", (.98, .48, .045))
panes = [pigment(f"Pane {k}", rgb, .4, 4) for k, rgb in enumerate([
    (.027,.103,.151), (.052,.184,.204), (.078,.21,.305), (.86,.44,.09), (.033,.077,.133)
])]


def finish(mat, bevel=0):
    obj = bpy.context.object
    obj.data.materials.append(mat)
    if bevel:
        edge = obj.modifiers.new("Chamfer", "BEVEL")
        edge.width, edge.segments = bevel, 2
    return obj


def box(x, y, z, w, d, h, mat, bevel=0, angle=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, z))
    obj = bpy.context.object
    for v in obj.data.vertices:
        v.co.x *= w
        v.co.y *= d
        v.co.z *= h
    obj.rotation_euler[2] = angle
    return finish(mat, bevel)


def drum(x, y, z, radius, height, mat, sides=32, horizontal=False):
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=radius, depth=height,
        location=(x,y,z), rotation=(pi/2 if horizontal else 0, 0, 0))
    return finish(mat)


def inscription(words, y, z, size, mat):
    bpy.ops.object.text_add(location=(0,y,z), rotation=(pi/2,0,0))
    curve = bpy.context.object.data
    curve.body, curve.align_x, curve.align_y = words, "CENTER", "CENTER"
    curve.size, curve.extrude, curve.space_character = size, .018, 1.13
    finish(mat)


def window(x, y, z, angle=0, width=1.18, height=1.95):
    def panel(u, v, dz, w, d, h, paint):
        box(x+u*cos(angle)-v*sin(angle),y+u*sin(angle)+v*cos(angle),z+dz,w,d,h,paint,angle=angle)
    panel(0,-.045,0,width+.25,.19,height+.26,stone)
    panel(0,-.15,0,width+.05,.08,height+.06,ink)
    panel(0,-.20,0,width,.035,height,rng.choice(panes))
    panel(0,-.23,0,.072,.042,height,trim)
    panel(0,-.23,.17,width,.042,.076,trim)
    panel(0,-.105,-height*.5-.1,width+.46,.40,.115,trim)


def steps(depth, width):
    for i in range(4):
        box(0, -depth-.95+i*.25, .085+i*.17, width-i*.13, 2.1-i*.5, .17, stone if i%2 else trim,.022)
    for s in (-1,1):
        for i in range(3):
            box(s*(width/2-.04),-depth-1.57+i*.58,.25+i*.12,.28,.59,.5+i*.24,shale,.04)


def clock(y, z):
    for r, dy, mat in ((1.16, 0, ink),(1.07,-.08,brass),(.97,-.16,trim)):
        drum(0,y+dy,z,r,.15,mat,48,True)
    for i in range(12):
        a = i*pi/6
        obj = box(.814*sin(a), y-.25, z+.814*cos(a), .079,.062,.21,ink)
        obj.rotation_euler[1] = a
    for a,r in ((-1.18,.53),(.50,.72)):
        obj = box(r*.5*sin(a),y-.29,z+r*.5*cos(a),.092,.065,r,ink)
        obj.rotation_euler[1] = a
    drum(0,y-.325,z,.105,.1,accent,16,True)


def library():
    box(0,0,3.99,18,8,7.86,wall,.05)
    for z,w,h,mat in ((.23,18.69,.52,shale),(.61,18.41,.25,stone),(4.18,18.31,.21,stone),
                      (7.72,18.36,.38,stone),(8,18.75,.22,trim),(8.21,18.49,.25,ink)):
        box(0,0,z,w,w-10,h,mat,.032)
    for s in (-1,1):
        for x in [-8.65,-6,-3.48,3.48,6,8.65]:
            box(x,s*4.054,4.14,.24,.21,6.9,accent)
        for x in (-7.32,-4.75,-2.34,0,2.34,4.75,7.32):
            if s < 0 and abs(x) < 2.5:
                continue
            for z in (2.37,5.93):
                window(x,4*s,z,0 if s<0 else pi)
        for y in (-2.44,0,2.44):
            for z in (2.37,5.93):
                window(9*s,y,z,s*pi/2)
        roof = box(0,2.12*s,9.24,18.97,4.84,.24,copper,.04)
        roof.rotation_euler[0] = -s*.44
        for t in range(-13,14):
            rib = box(t*.70,2.12*s,9.38,.064,4.85,.087,seam)
            rib.rotation_euler[0] = -s*.44
        for x in (-5.72, 4.21):
            if s < 0 and x < 0:
                continue
            box(x,s*.94,10.16,.86,.89,1.73,wall,.032)
            box(x,s*.94,11.06,1.08,1.12,.23,stone,.027)
        # Close the two ends of the pitched roof.
        bpy.ops.mesh.primitive_cone_add(vertices=3,radius1=1,radius2=1,depth=.15,location=(s*9.04,0,8.9))
        obj = bpy.context.object
        for v in obj.data.vertices:
            v.co.x, v.co.y, v.co.z = v.co.z, v.co.x*5, v.co.y*1.35
        finish(accent)
    box(0,0,10.34,19,.33,.33,seam,.09)
    box(0,-3.76,5.75,5.2,3.32,11.55,accent,.052)
    box(0,-5.449,2.09,3.08,.22,3.46,ink)
    for s in (-1,1):
        box(s*.65,-5.57,2.06,1.18,.15,2.94,copper)
        box(s*.61,-5.68,2.54,.88,.08,1.47,panes[3])
        for x in (1.91,2.36):
            box(x*s,-5.48,2.32,.31,.64,3.64,stone,.036)
        window(1.93*s,-5.41,6.13,width=.65,height=1.93)
    box(0,-5.42,4.38,5.63,1.07,.8,stone,.04)
    inscription("L I B R A R Y",-5.98,4.42,.46,ink)
    window(0,-5.41,6.12,width=1.53)
    for z, w, h, mat in ((7.73,5.61,.21,trim),(8.03,5.94,.37,stone),
                         (11.17,5.55,.23,trim),(11.47,5.99,.34,stone)):
        box(0,-3.76,z,w,w-1.69,h,mat,.053)
    clock(-5.48,9.68)
    bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=4.43, radius2=1.33, depth=2.02,
                                    location=(0,-3.76,12.62), rotation=(0,0,pi/4))
    finish(copper)
    box(0,-3.76,13.64,2.1,2.1,.27,seam,.04)
    drum(0,-3.76,14.11,.135,.96,brass)
    steps(5.49,4.74)
    return 6.45, 35.2


def observatory():
    box(0,0,3.19,10.85,10.85,6.25,stone,.16)
    for z,w,h,mat in ((.27,11.41,.53,shale),(.76,11.18,.41,wall),(4.43,11.13,.28,wall),
                       (6.18,11.29,.37,trim),(6.55,11.67,.42,shale),(6.84,11.48,.14,trim)):
        box(0,0,z,w,w,h,mat,.027)
    for side in range(4):
        a = side*pi/2
        for u in (-3.65,-1.21,1.21,3.65):
            x,y = u*cos(a)+5.43*sin(a), u*sin(a)-5.43*cos(a)
            if side or abs(u)>2:
                window(x,y,2.69,a,width=1.31,height=2.27)
            box(x,y,5.35,1.53,.22,.72,accent,angle=a)
        for u in (-4.92,-2.43,2.43,4.92):
            x,y = u*cos(a)+5.44*sin(a),u*sin(a)-5.44*cos(a)
            box(x,y,3.49,.28,.35,5.5,wall,angle=a)
    box(0,-5.49,2.38,3.69,.48,3.96,wall,.043)
    box(0,-5.78,2.27,2.96,.18,3.5,ink,.06)
    for s in (-1,1):
        box(.66*s,-5.86,2.22,1.21,.21,3.03,copper)
        drum(.66*s,-6,2.79,.39,.14,brass,28,True)
    box(0,-5.6,4.49,4.92,1.3,.82,accent,.055)
    inscription("OBSERVATORY",-6.29,4.5,.46,trim)
    drum(0,0,7.16,4.96,.68,wall)
    drum(0,0,7.52,5.16,.20,brass)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=4.83, location=(0,0,7.47))
    finish(copper)
    for i in range(12):
        bpy.ops.mesh.primitive_torus_add(major_radius=4.84,minor_radius=.083,major_segments=40,minor_segments=6,
                                       location=(0,0,7.47),rotation=(pi/2,0,i*pi/12))
        finish(seam)
    for k in range(-6,7):
        a = k*.213
        plate = box(.83,4.87*sin(a),7.47+4.87*cos(a),1.71,1.1,.19,ink if k%2 else shale)
        plate.rotation_euler[0] = -a
    for x,y in [(-4.53,-4.53),(4.53,4.53),(4.53,-4.53),(-4.53,4.53)]:
        drum(x,y,7.2,.38,.67,accent)
        drum(x,y,7.61,.45,.16,trim)
    steps(5.83,4.1)
    return 5.85, 29.5


height, distance = library() if args.building == 'library' else observatory()
bpy.ops.object.light_add(type="SUN")
sun = bpy.context.object
sun.data.energy, sun.data.angle = 2.4, .28
sun.rotation_euler = (radians(39),radians(-24),radians(-27))
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.lens = 39
cam.data.sensor_width = 36
truth = {}
for count, start, pitch in ((32, 0, 12), (24, 4.5, 36), (12, 10, 62)):
    for i in range(count):
        frame = len(truth)
        angle = radians(start + i*360/count)
        elevation = radians(pitch + 3*cos(angle*3))
        delta = distance * Vector((sin(angle)*cos(elevation), -cos(angle)*cos(elevation), sin(elevation)))
        cam.location = delta + Vector((0,0,height))
        cam.rotation_euler = (-delta).to_track_quat("-Z", "Y").to_euler()
        name = f"{frame:03d}.png"
        truth[name] = list(cam.location)
        if args.one is not None and args.one != frame:
            continue
        scene.render.filepath = str(folder / name)
        bpy.ops.render.render(write_still=True)
if args.one is None:
    (folder.parent / (args.building + '.json')).write_text(json.dumps(truth,indent=2),encoding="utf-8")
