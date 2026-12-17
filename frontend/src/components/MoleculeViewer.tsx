/**
 * 轻量分子 3D 查看器（three.js）：球棍模型 + 轨道旋转 + 滚轮缩放。
 *
 * 只渲染后端给出的坐标，不做任何化学推断；没有坐标就显示空状态。
 */
import { useEffect, useRef } from "react";
import * as THREE from "three";

type Atom = { el: string; x: number; y: number; z: number };
type Bond = { a: number; b: number; order?: number };

const ELEMENT_COLOR: Record<string, number> = {
  H: 0xf4f4f5, C: 0x3f3f46, N: 0x2563eb, O: 0xdc2626,
  P: 0xea580c, S: 0xeab308, F: 0x22c55e, Cl: 0x16a34a,
  Br: 0xa16207, I: 0x7c3aed, Cd: 0x94a3b8, Se: 0xf59e0b,
};
const ELEMENT_RADIUS: Record<string, number> = {
  H: 0.24, C: 0.36, N: 0.36, O: 0.34, P: 0.42, S: 0.42,
  F: 0.32, Cl: 0.4, Br: 0.44, I: 0.5, Cd: 0.6, Se: 0.56,
};

export function MoleculeViewer({ atoms, bonds, core, shell, height = 320, spin = true }:
  { atoms: Atom[]; bonds?: Bond[]; core?: { radius_A: number; center?: number[] };
    shell?: { inner_A: number; outer_A: number; material?: string | null };
    height?: number; spin?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !atoms?.length) return;

    const width = host.clientWidth || 320;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 2000);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);

    // 居中并缩放到视野
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const a of atoms) box.expandByPoint(v.set(a.x, a.y, a.z));
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length() || 10;
    const group = new THREE.Group();
    group.position.set(-center.x, -center.y, -center.z);
    scene.add(group);

    const sphereGeo = new THREE.SphereGeometry(1, 20, 16);
    // 量子点核心（半透明球），仅表面模式有
    if (core?.radius_A) {
      const coreMesh = new THREE.Mesh(
        new THREE.SphereGeometry(core.radius_A, 48, 36),
        new THREE.MeshStandardMaterial({
          color: 0x6366f1, transparent: true, opacity: 0.16,
          roughness: 0.35, metalness: 0.1, depthWrite: false,
        }));
      const c0 = core.center ?? [0, 0, 0];
      coreMesh.position.set(c0[0], c0[1], c0[2]);
      group.add(coreMesh);
    }
    // 壳层：内外两个半径之间的薄球壳（用两个透明球近似，内球略深）
    if (shell?.outer_A && shell.outer_A > (shell.inner_A ?? 0)) {
      const outer = new THREE.Mesh(
        new THREE.SphereGeometry(shell.outer_A, 48, 36),
        new THREE.MeshStandardMaterial({
          color: 0x94a3b8, transparent: true, opacity: 0.13,
          roughness: 0.5, metalness: 0.05, depthWrite: false,
          side: THREE.DoubleSide,
        }));
      group.add(outer);
    }
    for (const a of atoms) {
      const mat = new THREE.MeshStandardMaterial({
        color: ELEMENT_COLOR[a.el] ?? 0x71717a,
        roughness: 0.42, metalness: 0.05,
      });
      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.scale.setScalar(ELEMENT_RADIUS[a.el] ?? 0.34);
      mesh.position.set(a.x, a.y, a.z);
      group.add(mesh);
    }

    if (bonds?.length) {
      const cylGeo = new THREE.CylinderGeometry(0.09, 0.09, 1, 10);
      const bondMat = new THREE.MeshStandardMaterial({ color: 0xa1a1aa, roughness: 0.6 });
      for (const b of bonds) {
        const p1 = new THREE.Vector3(atoms[b.a].x, atoms[b.a].y, atoms[b.a].z);
        const p2 = new THREE.Vector3(atoms[b.b].x, atoms[b.b].y, atoms[b.b].z);
        const dir = new THREE.Vector3().subVectors(p2, p1);
        const len = dir.length();
        if (!len) continue;
        const mesh = new THREE.Mesh(cylGeo, bondMat);
        mesh.position.copy(p1).addScaledVector(dir, 0.5);
        mesh.scale.set(1, len, 1);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
        group.add(mesh);
      }
    }

    scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const key = new THREE.DirectionalLight(0xffffff, 1.7);
    key.position.set(1, 1.4, 1.2);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.6);
    fill.position.set(-1, -0.8, -1);
    scene.add(fill);

    camera.position.set(0, 0, size * 1.5);
    camera.lookAt(0, 0, 0);

    let dragging = false;
    let px = 0, py = 0;
    let rotX = 0.18, rotY = -0.4;
    let autoSpin = spin;

    const onDown = (e: PointerEvent) => { dragging = true; autoSpin = false; px = e.clientX; py = e.clientY; };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      rotY += (e.clientX - px) * 0.008;
      rotX += (e.clientY - py) * 0.008;
      rotX = Math.max(-1.45, Math.min(1.45, rotX));
      px = e.clientX; py = e.clientY;
    };
    const onUp = () => { dragging = false; };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camera.position.z = Math.max(size * 0.6, Math.min(size * 4, camera.position.z + e.deltaY * 0.06));
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });

    let raf = 0;
    const tick = () => {
      if (autoSpin) rotY += 0.004;
      group.rotation.x = rotX;
      group.rotation.y = rotY;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    tick();

    const onResize = () => {
      const w = host.clientWidth || width;
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
      renderer.setSize(w, height);
    };
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("resize", onResize);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("wheel", onWheel);
      renderer.dispose();
      sphereGeo.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          (o.geometry as THREE.BufferGeometry).dispose?.();
          (o.material as THREE.Material).dispose?.();
        }
      });
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
    };
  }, [atoms, bonds, core, height, spin]);

  if (!atoms?.length) {
    return (
      <div className="grid place-items-center rounded-[10px] border border-[var(--color-line)] bg-[var(--color-rail)] text-[11px] text-[var(--color-ink-3)]"
        style={{ height }}>
        没有 3D 坐标
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-[10px] border border-[var(--color-line)] bg-[var(--color-rail)]"
      style={{ height }} ref={hostRef} />
  );
}
