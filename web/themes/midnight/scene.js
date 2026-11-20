import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const bays = [[-7,0,1],[-10,0,-7],[-6,0,-10],[7,0,1],[10,0,-7],[6,0,-10],[-3.1,0,-17],[0,0,-20],[3.1,0,-17]];

function batchAssembly(root) {
  if (!root) return;
  root.updateWorldMatrix(true,true);
  const inverse=root.matrixWorld.clone().invert(), batches=new Map(), originals=[];
  root.traverse((obj)=>{
    if(!obj.isMesh || Array.isArray(obj.material))return;
    const transformed=obj.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse,obj.matrixWorld));
    const geometry=transformed.index?transformed.toNonIndexed():transformed;
    if(transformed!==geometry)transformed.dispose();
    if(!geometry.attributes.uv)geometry.setAttribute('uv',new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count*2),2));
    for(const name of Object.keys(geometry.attributes))if(!['position','normal','uv'].includes(name))geometry.deleteAttribute(name);
    if(!batches.has(obj.material))batches.set(obj.material,[]);
    batches.get(obj.material).push(geometry);originals.push(obj);
  });
  for(const [material,geometries] of batches){
    const geometry=mergeGeometries(geometries);
    if(geometry)root.add(new THREE.Mesh(geometry,material));
    geometries.forEach((part)=>part.dispose());
  }
  originals.forEach((obj)=>{obj.removeFromParent();obj.geometry.dispose();});
}

export function createDriveIn(host, { onFrame, onReady, onError }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.domElement.className = 'drivein-canvas';
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#222536', .008);
  const camera = new THREE.PerspectiveCamera(48, 1, .05, 150);
  scene.add(new THREE.HemisphereLight('#bccbe5', '#493c36', 1.5));
  const moon = new THREE.DirectionalLight('#c2d5ff', 1.8);
  moon.position.set(-12,18,8);
  scene.add(moon);
  const warm = new THREE.DirectionalLight('#e4b58b', .9);
  warm.position.set(16,8,-20);
  scene.add(warm);
  const spill = new THREE.PointLight('#d1ddfa', 110, 70, 1.4);
  spill.position.set(0,8,-22);
  scene.add(spill);
  const shadowCanvas=document.createElement('canvas');shadowCanvas.width=64;shadowCanvas.height=64;
  const ctx=shadowCanvas.getContext('2d');
  const gradient=ctx.createRadialGradient(32,32,5,32,32,32);gradient.addColorStop(0,'#000b');gradient.addColorStop(1,'#0000');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);
  const shadowMaterial=new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(shadowCanvas),transparent:true,depthWrite:false,opacity:.8});
  const shadows=bays.map(([x,,z])=>{
    const shadow=new THREE.Mesh(new THREE.PlaneGeometry(3.4,6),shadowMaterial);
    shadow.rotation.x=-Math.PI/2;shadow.position.set(x,.01,z);scene.add(shadow);return shadow;
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.35,1.39,48),
    new THREE.MeshBasicMaterial({ color: '#d8c7a1', transparent: true, opacity: .6, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.scale.y = 1.8;
  ring.visible = false;
  scene.add(ring);
  let model, disposed = false, frame = 0, arrival = null, yaw = 0, pitch = 0, activeBays = new Set();
  let screenCorners=[[-14,18.375,-28.85],[14,18.375,-28.85],[14,2.625,-28.85],[-14,2.625,-28.85]];
  let width = 1, height = 1;
  let frames=0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const project = (point) => {
    const value = new THREE.Vector3(...point).project(camera);
    return { x: (value.x + 1) * width / 2, y: (1 - value.y) * height / 2, visible: value.z < 1 };
  };
  const disposeModel = (root) => {
    const geometries = new Set(), materials = new Set(), textures = new Set();
    root?.traverse((obj) => {
      if (obj.geometry) geometries.add(obj.geometry);
      for (const mat of (Array.isArray(obj.material) ? obj.material : [obj.material])) {
        if (!mat) continue;
        materials.add(mat);
        for (const value of Object.values(mat)) if (value?.isTexture) textures.add(value);
      }
    });
    textures.forEach((texture) => { texture.source?.data?.close?.(); texture.dispose(); });
    materials.forEach((mat) => mat.dispose());
    geometries.forEach((geometry) => geometry.dispose());
  };
  function draw(now = performance.now()) {
    frame = 0;
    if (disposed || document.hidden) return;
    let amount = 1;
    if (arrival) {
      amount = Math.min(1, (now - arrival.start) / 2200);
      if (amount === 1) { const resolve = arrival.resolve; arrival = null; resolve(); }
    }
    const ease = 1 - Math.pow(1 - amount, 3);
    camera.position.set(0,1.35+(1-ease)*.45,12+(1-ease)*5);
    camera.lookAt(0,2.6,-20);
    camera.rotateY(yaw);
    camera.rotateX(pitch);
    camera.updateMatrixWorld();
    const cockpit = model?.getObjectByName('Cockpit');
    if (cockpit) cockpit.visible = ease > .85;
    renderer.render(scene,camera);
    host.dataset.renderCalls=String(renderer.info.render.calls);
    host.dataset.renderFrames=String(++frames);
    onFrame({
      screen: screenCorners.map(project),
      bays: bays.map(([x,y,z]) => ({ ...project([x,y+1,z]), width: Math.max(36, (project([x+1.25,y,z]).x-project([x-1.25,y,z]).x)),
        height: Math.max(30, Math.abs(project([x,y,z+2.25]).y-project([x,y+1.5,z-1]).y)) })),
      arriving: !!arrival,
    });
    if (arrival) invalidate();
  }
  function invalidate() { if (!frame && !disposed && !document.hidden) frame = requestAnimationFrame(draw); }
  function resize() {
    width = Math.max(1,host.clientWidth); height = Math.max(1,host.clientHeight);
    camera.aspect = width / height;
    camera.fov = Math.max(48, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(24)) * 1.85 / camera.aspect)));
    camera.updateProjectionMatrix();
    renderer.setSize(width,height,false);
    invalidate();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  const contextLost = (event) => { event.preventDefault(); if (!disposed) onError(new Error('Graphics context lost')); };
  renderer.domElement.addEventListener('webglcontextlost',contextLost);
  document.addEventListener('visibilitychange',invalidate);
  new GLTFLoader().load('/web/themes/assets/drive-in.glb', (gltf) => {
    if (disposed) { disposeModel(gltf.scene); return; }
    model = gltf.scene;
    model.updateMatrixWorld(true);
    const surface=model.getObjectByName('ProjectionSurface');
    if(surface?.geometry){
      surface.geometry.computeBoundingBox();
      const {min,max}=surface.geometry.boundingBox;
      screenCorners=[[min.x,max.y,max.z],[max.x,max.y,max.z],[max.x,min.y,max.z],[min.x,min.y,max.z]]
        .map((point)=>surface.localToWorld(new THREE.Vector3(...point)).toArray());
    }
    for(let i=0;i<9;i+=1)batchAssembly(model.getObjectByName(`Bay_${i}`));
    batchAssembly(model.getObjectByName('Cockpit'));
    scene.add(model);
    for (let i=0;i<9;i+=1) { const bay=model.getObjectByName(`Bay_${i}`); if (bay) bay.visible=activeBays.has(i); }
    resize();
    onReady();
  }, undefined, (error) => { if (!disposed) onError(error); });
  resize();
  return {
    setBays(indices) {
      activeBays = new Set(indices);
      shadows.forEach((shadow,index)=>{shadow.visible=activeBays.has(index);});
      for (let i=0;i<9;i+=1) { const bay=model?.getObjectByName(`Bay_${i}`); if (bay) bay.visible=activeBays.has(i); }
      invalidate();
    },
    highlight(index) {
      ring.visible = index != null && activeBays.has(index);
      if (ring.visible) ring.position.set(bays[index][0],.025,bays[index][2]);
      invalidate();
    },
    look(dx,dy) { if (!reduced && !arrival) { yaw=THREE.MathUtils.clamp(yaw+dx*.001,-.085,.085); pitch=THREE.MathUtils.clamp(pitch+dy*.0008,-.035,.035); invalidate(); } },
    recenter() { yaw=0;pitch=0;invalidate(); },
    arrive() {
      this.skip(); this.recenter();
      if (reduced) return Promise.resolve();
      return new Promise((resolve) => { arrival={ start:performance.now(),resolve }; invalidate(); });
    },
    skip() { if (arrival) { const resolve=arrival.resolve;arrival=null;resolve();invalidate(); } },
    dispose() {
      if (disposed) return;
      this.skip(); disposed=true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('visibilitychange',invalidate);
      renderer.domElement.removeEventListener('webglcontextlost',contextLost);
      disposeModel(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
