"""Build original editable Midnight models, web GLB and seated-view fallback.

blender --background --python scripts/create-drivein-scene.py [-- --source-only]
Coordinates below are web coordinates (Y up); glTF handles conversion.
"""
import math
import random
import sys
from pathlib import Path
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'design-sources' / 'midnight'
ASSETS = ROOT / 'web' / 'themes' / 'assets'
SOURCE.mkdir(parents=True, exist_ok=True)
ASSETS.mkdir(parents=True, exist_ok=True)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.context.preferences.filepaths.save_version = 0

def xyz(p):
    return Vector((p[0], -p[2], p[1]))

def material(name, color, metal=0, roughness=.55, emission=0):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    node = mat.node_tree.nodes.get('Principled BSDF')
    node.inputs['Base Color'].default_value = (*color, 1)
    node.inputs['Metallic'].default_value = metal
    node.inputs['Roughness'].default_value = roughness
    if emission:
        node.inputs['Emission Color'].default_value = (*color, 1)
        node.inputs['Emission Strength'].default_value = emission
    return mat

asphalt = material('Fine asphalt', (.07,.075,.085), roughness=.98)
stripe = material('Faded bay lines', (.36,.34,.29), roughness=.95)
steel = material('Galvanized steel', (.22,.25,.28), .65,.48)
black = material('Rubber and dark trim', (.016,.02,.023), roughness=.85)
leather = material('Charcoal stitched leather', (.028,.033,.038), roughness=.8)
glass = material('Dusk reflected glass', (.065,.11,.145), .6,.2)
chrome = material('Satin aluminum', (.48,.49,.45), .8,.3)
red = material('Warm rear reflectors', (.36,.027,.018), .15,.25,.35)
cream = material('Ivory screen surround', (.72,.70,.62), roughness=.8)
screen = material('Projection face', (.045,.055,.07), roughness=1)
amber = material('Dashboard amber', (.5,.24,.08), roughness=.5, emission=.5)
paints = [material(name, color, .5,.28) for name,color in [
    ('Pine enamel', (.12,.21,.19)), ('Muted pearl', (.47,.45,.36)),
    ('Slate enamel', (.16,.23,.29)), ('Oxblood enamel', (.24,.08,.075))]]

# Pack a repeatable texture into the GLB; no downloaded or remote assets.
rng = random.Random(13)
texture = bpy.data.images.new('Asphalt grain', width=128, height=128)
pixels = []
for _ in range(128*128):
    value = rng.uniform(.21,.34)
    pixels.extend((value*.94,value*.98,value,1))
texture.pixels = pixels
texture.pack()
node = asphalt.node_tree.nodes.new('ShaderNodeTexImage')
node.image = texture
asphalt.node_tree.links.new(node.outputs['Color'], asphalt.node_tree.nodes.get('Principled BSDF').inputs['Base Color'])

def box(name, position, dimensions, mat, bevel=.025):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz(position))
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = (dimensions[0],dimensions[2],dimensions[1])
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    if bevel:
        modifier = obj.modifiers.new('Manufactured edge','BEVEL')
        modifier.width = bevel
        modifier.segments = 3
        obj.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    return obj

def beam(name,a,b,width,mat=steel):
    direction = xyz(b)-xyz(a)
    obj = box(name,(Vector(a)+Vector(b))/2,(width,direction.length,width),mat,.008)
    obj.rotation_euler = direction.to_track_quat('Z','Y').to_euler()
    return obj

def loft(name,rings,mat):
    vertices = []
    for z,width,bottom,shoulder,top in rings:
        for x,y in [(-width*.87,bottom),(-width,shoulder),(-width*.84,top),
                    (width*.84,top),(width,shoulder),(width*.87,bottom)]:
            vertices.append(xyz((x,y,z)))
    faces = [tuple(reversed(range(6))),tuple(range(len(vertices)-6,len(vertices)))]
    for ring in range(len(rings)-1):
        for i in range(6):
            faces.append((ring*6+i,ring*6+(i+1)%6,(ring+1)*6+(i+1)%6,(ring+1)*6+i))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],faces)
    mesh.update()
    obj = bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    modifier = obj.modifiers.new('Coachwork seams','BEVEL')
    modifier.width = .055
    modifier.segments = 3
    obj.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    return obj

def build_car(variant):
    before = set(bpy.data.objects)
    paint = paints[variant]
    loft('Sculpted body',[(2.12,.81,.32,.61,.76),(1.6,.95,.31,.72,.86),
        (.65,.97,.32,.76,.92),(-1.25,.93,.33,.72,.85),(-2.12,.79,.35,.59,.72)],paint)
    loft('Window cabin',[(1.05,.73,.83,.94,1.02),(.45,.71,.86,1.38,1.43),
        (-.65,.67,.86,1.38,1.43),(-1.25,.70,.84,.97,1.04)],glass)
    box('Curved roof',(0,1.425,-.1),(1.25,.09,1.03),paint,.08)
    for side in [-1,1]:
        beam('Chrome window surround',(side*.73,.92,.96),(side*.66,1.40,.43),.032,chrome)
        beam('Rear window surround',(side*.66,1.40,.43),(side*.73,.92,1.05),.035,paint)
        beam('Door pillar',(side*.72,.9,-.12),(side*.66,1.4,-.12),.055,paint)
        box('Door handle',(side*.945,.8,.05),(.025,.035,.22),chrome,.012)
        box('Wing mirror',(side*1.03,1.0,-.78),(.17,.12,.23),paint,.045)
        box('Tail lamp',(side*.62,.63,2.105),(.31,.14,.035),red,.02)
        box('Rear lamp trim',(side*.62,.63,2.08),(.35,.18,.03),chrome,.02)
        for z in [-1.35,1.3]:
            bpy.ops.mesh.primitive_torus_add(major_radius=.245,minor_radius=.085,
                major_segments=20,minor_segments=8,location=xyz((side*.88,.32,z)),rotation=(0,math.pi/2,0))
            bpy.context.object.name = 'Rounded tyre'
            bpy.context.object.data.materials.append(black)
            bpy.ops.mesh.primitive_cylinder_add(vertices=20,radius=.19,depth=.045,
                location=xyz((side*.965,.32,z)),rotation=(0,math.pi/2,0))
            bpy.context.object.name = 'Inset alloy wheel'
            bpy.context.object.data.materials.append(chrome)
    box('Rear bumper',(0,.40,2.13),(1.65,.095,.09),chrome,.035)
    box('Front bumper',(0,.4,-2.13),(1.6,.09,.08),chrome,.03)
    box('Rear plate',(0,.57,2.16),(.34,.13,.012),cream,.01)
    return set(bpy.data.objects)-before

ground = box('Asphalt lot',(0,-.13,-14),(64,.2,94),asphalt,0)
for uv in ground.data.uv_layers.active.data:
    uv.uv *= 32
positions = [(-7,0,1),(-10,0,-7),(-6,0,-10),(7,0,1),(10,0,-7),(6,0,-10),
             (-3.1,0,-17),(0,0,-20),(3.1,0,-17)]
templates = [build_car(0),build_car(1)]
for index,position in enumerate(positions):
    bpy.ops.object.empty_add(location=xyz(position))
    parent = bpy.context.object
    parent.name = f'Bay_{index}'
    parent['bayIndex'] = index
    for template in templates[index%2]:
        obj = template.copy()
        obj.data = template.data
        bpy.context.collection.objects.link(obj)
        obj.parent = parent
    for side in [-1,1]:
        box('Bay stripe',(position[0]+side*1.3,.005,position[2]),(.035,.012,5.4),stripe,0)
for template in set().union(*templates):
    bpy.data.objects.remove(template,do_unlink=True)
for x in [-14.25,14.25]:
    beam('Screen upright',(x,0,-29.3),(x,18.2,-29.3),.18)
    beam('Back support',(x,9,-29.3),(x,0,-35),.12)
    box('Concrete footing',(x,.12,-29.3),(.9,.24,.9),stripe)
for y in [3,10.5,18.1]:
    beam('Cross rail',(-14.3,y,-29.3),(14.3,y,-29.3),.13)
for x in range(-14,14,4):
    beam('Truss diagonal',(x,1,-29.3),(min(x+4,14),4.2,-29.3),.06)
box('Screen frame',(0,10.5,-29),(28.5,16.18,.18),cream,.045)
box('ProjectionSurface',(0,10.5,-28.88),(28,15.75,.025),screen,0)

before = set(bpy.data.objects)
box('Dashboard padded top',(0,.85,10.2),(3.1,.28,.65),leather,.12)
box('Dashboard fascia',(0,.78,10.55),(2.9,.3,.12),black,.06)
box('Low hood',(0,.55,9.55),(2.50,.16,1.7),paints[2],.08)
beam('Dashboard brightwork',(-1.42,.88,10.64),(1.42,.88,10.64),.018,chrome)
for side in [-1,1]:
    beam('Windshield pillar',(side*1.55,.65,10.0),(side*1.45,2.25,10.1),.11,leather)
beam('Windshield upper lip',(-1.45,2.25,10.1),(1.45,2.25,10.1),.11,leather)
box('Rearview mirror',(.78,1.99,10.3),(.33,.12,.055),black,.03)
box('Rearview reflection',(.78,1.99,10.334),(.29,.085,.008),glass,.02)
beam('Mirror stem',(.78,2.25,10.1),(.78,2.02,10.3),.025,steel)
for x in [-.72,-.45]:
    bpy.ops.mesh.primitive_torus_add(major_radius=.083,minor_radius=.008,major_segments=32,
        minor_segments=6,location=xyz((x,.84,10.65)),rotation=(math.pi/2,0,0))
    bpy.context.object.data.materials.append(chrome)
    box('Instrument glow',(x,.84,10.66),(.10,.014,.006),amber,.003)
bpy.ops.mesh.primitive_torus_add(major_radius=.27,minor_radius=.023,major_segments=48,
    minor_segments=8,location=xyz((-.53,.78,11.0)),rotation=(math.pi/2+.15,0,0))
bpy.context.object.name = 'Leather steering wheel'
bpy.context.object.data.materials.append(leather)
beam('Steering spoke',(-.53,.78,11.0),(-.78,.78,11.0),.027,chrome)
beam('Steering spoke',(-.53,.78,11.0),(-.28,.78,11.0),.027,chrome)
beam('Steering spoke',(-.53,.78,11.0),(-.53,.52,11.0),.027,chrome)
parts = set(bpy.data.objects)-before
bpy.ops.object.empty_add(location=(0,0,0))
cockpit = bpy.context.object
cockpit.name = 'Cockpit'
for obj in parts:
    obj.parent = cockpit

scene = bpy.context.scene
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs['Color'].default_value = (.10,.14,.24,1)
scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value = .55
scene.render.engine = 'CYCLES'
scene.cycles.samples = 16
scene.cycles.use_denoising = True
scene.view_settings.view_transform = 'AgX'
scene.render.resolution_x = 1600
scene.render.resolution_y = 900
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.quality = 88

def light(name,p,energy,color,size,target):
    data = bpy.data.lights.new(name,'AREA')
    data.energy = energy
    data.color = color
    data.shape = 'DISK'
    data.size = size
    obj = bpy.data.objects.new(name,data)
    scene.collection.objects.link(obj)
    obj.location = xyz(p)
    obj.rotation_euler = (xyz(target)-obj.location).to_track_quat('-Z','Y').to_euler()

light('Blue hour',(-12,18,4),4200,(.55,.68,1),25,(0,0,-5))
light('Last horizon light',(20,10,-20),3000,(1,.64,.43),20,(0,0,-5))
light('Screen bounce',(0,9,-23),2200,(.78,.85,1),18,(0,0,4))
light('Cabin fill',(0,2,12),30,(.62,.70,1),3,(0,.6,10))
data = bpy.data.cameras.new('Seated perspective')
camera = bpy.data.objects.new('Seated perspective',data)
scene.collection.objects.link(camera)
camera.location = xyz((0,1.35,12))
camera.rotation_euler = (xyz((0,2.6,-20))-camera.location).to_track_quat('-Z','Y').to_euler()
data.type = 'PERSP'
data.lens_unit = 'FOV'
data.sensor_fit = 'VERTICAL'
data.lens = data.sensor_height / (2 * math.tan(math.radians(48)/2))
data.clip_start = .05
scene.camera = camera
scene.render.filepath = str(ASSETS/'drive-in-seated.webp')
bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE/'midnight-drive-in.blend'))
bpy.ops.export_scene.gltf(filepath=str(ASSETS/'drive-in.glb'),export_format='GLB',
    export_cameras=False,export_lights=False,export_apply=True)
if '--source-only' not in sys.argv:
    bpy.ops.render.render(write_still=True)
print('Midnight seated model, GLB and fallback exported.')
