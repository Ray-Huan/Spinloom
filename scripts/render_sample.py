"""Build an original compact camera in Blender 4.5 and photograph a ring of views.
Run this optional script with Blender's bpy module. Only the pictures go into Spinloom.
"""
from math import cos, sin, pi, radians
from pathlib import Path
import argparse

import bpy
from mathutils import Vector

args = argparse.ArgumentParser()
args.add_argument("output", type=Path)
args.add_argument("--count", type=int, default=24)
args.add_argument("--only", type=int)
args.add_argument("--samples", type=int, default=20)
args.add_argument("--size", type=int, default=640)
args.add_argument("--tilt", type=float, default=12)
args.add_argument("--gpu", action="store_true")
options = args.parse_args()
options.output.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.world = bpy.data.worlds.new("Studio")
scene.world.use_nodes = True
scene.world.node_tree.nodes.get("Background").inputs["Color"].default_value = (0.72, 0.8, 0.92, 1)
scene.render.engine = "CYCLES"
scene.cycles.samples = options.samples
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = options.size
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.quality = 92
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
if options.gpu:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "OPTIX"
    scene.cycles.device = "GPU"


def paint(name, color, rough=0.35, metal=0.02, grain=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    graph = mat.node_tree
    shader = graph.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = rough
    shader.inputs["Metallic"].default_value = metal
    if grain:
        noise = graph.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 145
        noise.inputs["Detail"].default_value = 2
        bump = graph.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.34
        bump.inputs["Distance"].default_value = 0.009
        graph.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        graph.links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    return mat


orange = paint("Clementine", (0.93, 0.093, 0.007), 0.42, grain=True)
cream = paint("Bone", (0.97, 0.852, 0.59), 0.29)
dark = paint("Carbon", (0.016, 0.022, 0.026), 0.38, grain=True)
rubber = paint("Knurl", (0.005, 0.006, 0.009), 0.5)
chrome = paint("Aluminium", (0.65, 0.66, 0.64), 0.24, 0.8)
steel = paint("Titanium", (0.066, 0.074, 0.082), 0.24, 0.72)
glass = paint("Optics", (0.003, 0.013, 0.035), 0.112, 0.55)
cyan = paint("Coating", (0.017, 0.24, 0.29), 0.18, 0.46)
ink = paint("Ink", (0.8, 0.801, 0.65))
red = paint("Light", (1.0, 0.018, 0.002), 0.18)


def finish(mat, bevel):
    shape = bpy.context.object
    shape.data.materials.append(mat)
    if bevel:
        fillet = shape.modifiers.new("Edge", "BEVEL")
        fillet.width = bevel
        fillet.segments = 8 if bevel > 0.05 else 3
        fillet.harden_normals = True
        shape.modifiers.new("Normals", "WEIGHTED_NORMAL")
    return shape


def box(center, size, mat, bevel=0.03):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    bpy.context.object.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(mat, bevel)


def disk(x, y, z, radius, depth, mat, bevel=0.009, up=False):
    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=radius, depth=depth,
                                       location=(x, y, z), rotation=(0 if up else pi/2, 0, 0))
    return finish(mat, bevel)


def text(string, x, y, z, size, mat, rear=False):
    bpy.ops.object.text_add(location=(x, y, z), rotation=(pi / 2, 0, pi if rear else 0))
    data = bpy.context.object.data
    data.body = string
    data.size = size
    data.align_x = "CENTER"
    data.align_y = "CENTER"
    data.extrude = 0.001
    data.materials.append(mat)


# The lens and grip have different depths so flipped input order is easy to spot.
box((0, 0, 0), (3.26, 1.10, 2.10), cream, 0.22)
box((0, 0, -0.145), (3.286, 1.117, 1.596), orange, 0.158)
box((-1.29, -0.516, -0.13), (0.448, 0.416, 1.524), dark, 0.169)
for i in range(7):
    box((-1.29 + (i-3) * 0.041, -0.714, -0.13), (0.027, 0.043, 1.19), rubber, 0.012)
for y, r, depth, material in [(-0.55, 0.918, 0.11, cream), (-0.63, 0.873, 0.109, chrome),
                               (-0.738, 0.828, 0.186, dark), (-0.855, 0.813, 0.132, steel),
                               (-0.95, 0.782, 0.091, dark), (-0.998, 0.733, 0.022, chrome),
                               (-1.015, 0.707, 0.035, rubber), (-1.03, 0.501, 0.038, steel),
                               (-1.047, 0.473, 0.02, dark), (-1.061, 0.432, 0.022, cyan),
                               (-1.069, 0.405, 0.012, glass), (-1.078, 0.327, 0.016, steel),
                               (-1.09, 0.276, 0.018, glass), (-1.10, 0.178, 0.018, rubber)]:
    disk(0.196, y, -0.104, r, depth, material)
for i in range(80):
    t = 2 * pi * i / 80
    grip = box((0.196 + 0.818 * sin(t), -0.79, -0.104 + 0.818 * cos(t)),
               (0.023, 0.174, 0.038), rubber, 0.01)
    grip.rotation_euler[1] = t
for i in range(24):
    t = 2 * pi * i / 24
    if abs(sin(t)) > 0.62:
        tick = box((0.196 + 0.604 * sin(t), -1.034, -0.104 + 0.604 * cos(t)),
                   (0.009, 0.006, 0.078 if i % 3 == 0 else 0.037), ink, 0.001)
        tick.rotation_euler[1] = t
text("SPINLOOM", 0.196, -1.038, 0.479, 0.094, ink)
text("28 / 2.8", 0.196, -1.038, -0.698, 0.095, ink)
disk(0.018, -1.089, 0.122, 0.047, 0.023, cyan)
disk(0.066, -1.09, 0.051, 0.019, 0.02, ink)
box((1.127, -0.533, 0.819), (0.654, 0.119, 0.303), dark, 0.056)
box((1.127, -0.586, 0.819), (0.548, 0.04, 0.215), chrome, 0.017)
for i in range(14):
    box((0.885 + 0.037 * i, -0.613, 0.819), (0.021, 0.018, 0.175), ink, 0.005)
box((-0.829, -0.531, 0.817), (0.55, 0.107, 0.29), dark, 0.051)
box((-0.829, -0.589, 0.814), (0.359, 0.022, 0.19), glass, 0.01)
disk(-0.393, -0.554, 0.823, 0.077, 0.07, red)
text("S / 01", 1.271, -0.566, 0.402, 0.151, cream)
for x, r in [(-1.086, 0.316), (0.973, 0.326)]:
    disk(x, 0.012, 1.037, r, 0.117, steel, up=True)
    disk(x, 0.012, 1.11, r - 0.028, 0.112, chrome, up=True)
    disk(x, 0.012, 1.174, r - 0.103, 0.061, orange if x < 0 else dark, up=True)
box((0, 0.519, -0.092), (2.902, 0.19, 1.381), dark, 0.082)
box((0.234, 0.611, -0.09), (2.195, 0.063, 1.167), steel, 0.031)
box((0.234, 0.645, -0.09), (2.054, 0.025, 1.035), glass, 0.012)
text("SPINLOOM", 0.234, 0.664, -0.09, 0.191, ink, True)
for i in range(3):
    disk(-1.145, 0.62, 0.284 - i * 0.35, 0.123, 0.071, [red, chrome, steel][i])
box((-0.829, 0.543, 0.817), (0.625, 0.14, 0.302), dark, 0.063)
box((-0.829, 0.621, 0.817), (0.419, 0.02, 0.186), glass, 0.009)
for x in (-1.60, 1.60):
    box((x, 0.055, 0.6), (0.161, 0.359, 0.177), steel, 0.051)


def look_at(obj):
    obj.rotation_euler = (-Vector(obj.location)).to_track_quat("-Z", "Y").to_euler()


for pos, power, size in [((-3, -4, 5), 410, 3.0), ((4, 1, 3.5), 355, 3), ((0, 3, 1.5), 112, 2)]:
    bpy.ops.object.light_add(type="AREA", location=pos)
    light = bpy.context.object
    light.data.energy = power
    light.data.size = size
    look_at(light)

bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.type = "ORTHO"
cam.data.ortho_scale = 4.24
tilt = radians(options.tilt)
for frame in range(options.count):
    if options.only is not None and frame != options.only:
        continue
    angle = 2 * pi * frame / options.count
    cam.location = 10 * Vector((sin(angle) * cos(tilt), -cos(angle) * cos(tilt), sin(tilt)))
    look_at(cam)
    scene.render.filepath = str((options.output / f"ring-{frame:02}.webp").resolve())
    bpy.ops.render.render(write_still=True)
