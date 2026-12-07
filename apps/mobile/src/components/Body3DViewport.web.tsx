import { createElement, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as THREE from 'three';
import type { Body3DViewportProps, Equipped3DClothing } from './Body3DViewport';
import { Body3DViewport as SvgFallbackViewport } from './Body3DViewport';

function parseColor(hex: string | null | undefined, fallback: string): THREE.Color {
  try {
    return new THREE.Color(hex || fallback);
  } catch {
    return new THREE.Color(fallback);
  }
}

function buildSculptedTorso(morphology: 'woman' | 'man', expand = 0): THREE.LatheGeometry {
  // Profil vertical de y = 0 (entrejambe) à y = 0.62 (haut des épaules)
  const pts: THREE.Vector2[] =
    morphology === 'woman'
      ? [
          new THREE.Vector2(0.01, 0.0),
          new THREE.Vector2(0.145 + expand, 0.04),
          new THREE.Vector2(0.172 + expand, 0.12), // Hanches
          new THREE.Vector2(0.118 + expand, 0.27), // Taille marquée
          new THREE.Vector2(0.154 + expand, 0.43), // Buste
          new THREE.Vector2(0.165 + expand, 0.54), // Épaules
          new THREE.Vector2(0.068 + expand, 0.61), // Base du cou
        ]
      : [
          new THREE.Vector2(0.01, 0.0),
          new THREE.Vector2(0.15 + expand, 0.04),
          new THREE.Vector2(0.16 + expand, 0.13), // Hanches
          new THREE.Vector2(0.148 + expand, 0.28), // Taille droite
          new THREE.Vector2(0.186 + expand, 0.45), // Torse athlétique
          new THREE.Vector2(0.205 + expand, 0.55), // Épaules larges
          new THREE.Vector2(0.075 + expand, 0.62), // Base du cou
        ];
  const geo = new THREE.LatheGeometry(pts, 32);
  // Aplatir légèrement l'axe Z pour une vraie silhouette anatomique (plus large de face que de profil)
  geo.scale(1.04, 1, 0.68);
  geo.computeVertexNormals();
  return geo;
}

function buildLimb(radiusTop: number, radiusBottom: number, length: number): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, 20);
  geo.computeVertexNormals();
  return geo;
}

function populateAvatarGroup(
  root: THREE.Group,
  morphology: 'woman' | 'man',
  skinToneHex: string,
  equipped: Equipped3DClothing
) {
  while (root.children.length > 0) {
    const child = root.children[0]!;
    root.remove(child);
    child.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }

  const skinMat = new THREE.MeshStandardMaterial({
    color: parseColor(skinToneHex, '#D5A17E'),
    roughness: 0.58,
    metalness: 0.04,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#231C18'),
    roughness: 0.72,
    metalness: 0.08,
  });
  const swimsuitMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#D8C3A5'), // Maillot beige
    roughness: 0.68,
    metalness: 0.04,
  });

  const isWoman = morphology === 'woman';
  const shoulderX = isWoman ? 0.195 : 0.235;
  const hipX = isWoman ? 0.092 : 0.095;

  // --- 1. Tête & Visage sculpté (nez, menton, oreilles, cheveux) ---
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.54, 0);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.112, 28, 24), skinMat);
  cranium.scale.set(0.92, 1.12, 0.98);
  headGroup.add(cranium);

  // Nez (indispensable pour identifier immédiatement Face vs Profil à 90° !)
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.045, 12), skinMat);
  nose.rotation.x = Math.PI * 0.46;
  nose.position.set(0, -0.008, 0.115);
  headGroup.add(nose);

  // Yeux subtils
  const eyeMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#1B1817'), roughness: 0.25 });
  [-0.036, 0.036].forEach((ex) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 10), eyeMat);
    eye.position.set(ex, 0.015, 0.098);
    headGroup.add(eye);
  });

  // Oreilles
  [-0.102, 0.102].forEach((earX) => {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 12), skinMat);
    ear.scale.set(0.45, 1.1, 0.75);
    ear.position.set(earX, -0.005, -0.005);
    headGroup.add(ear);
  });

  // Coiffure 3D
  const hairTop = new THREE.Mesh(new THREE.SphereGeometry(0.118, 24, 20), hairMat);
  hairTop.scale.set(0.96, 1.06, 1.02);
  hairTop.position.set(0, 0.024, -0.018);
  headGroup.add(hairTop);

  if (isWoman) {
    const hairBack = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.128, 0.25, 20), hairMat);
    hairBack.scale.set(0.95, 1, 0.65);
    hairBack.position.set(0, -0.09, -0.055);
    headGroup.add(hairBack);
  }
  root.add(headGroup);

  // --- 2. Cou ---
  const neck = new THREE.Mesh(buildLimb(0.048, 0.056, 0.13), skinMat);
  neck.position.set(0, 1.38, 0);
  root.add(neck);

  // --- 3. Torse ---
  const torso = new THREE.Mesh(buildSculptedTorso(morphology, 0), isWoman && !equipped.torso ? swimsuitMat : skinMat);
  torso.position.set(0, 0.76, 0);
  root.add(torso);

  // Bas maillot beige pour l'homme (ou quand pas de pantalon)
  if (!isWoman && !equipped.legs) {
    const shortsGeo = buildSculptedTorso('man', 0.012);
    const shorts = new THREE.Mesh(shortsGeo, swimsuitMat);
    shorts.scale.set(1, 0.34, 1.02);
    shorts.position.set(0, 0.755, 0);
    root.add(shorts);
  }

  // --- 4. Bras & Mains ---
  [-1, 1].forEach((side) => {
    const armGroup = new THREE.Group();
    armGroup.position.set(side * shoulderX, 1.28, 0);
    armGroup.rotation.z = side * 0.11;

    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.054, 16, 16), skinMat);
    armGroup.add(shoulder);

    const upperArm = new THREE.Mesh(buildLimb(0.046, 0.038, 0.27), skinMat);
    upperArm.position.set(0, -0.14, 0);
    armGroup.add(upperArm);

    const forearm = new THREE.Mesh(buildLimb(0.036, 0.028, 0.25), skinMat);
    forearm.position.set(side * 0.01, -0.39, 0.025);
    forearm.rotation.x = -0.1;
    armGroup.add(forearm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 12), skinMat);
    hand.scale.set(0.65, 1.35, 0.85);
    hand.position.set(side * 0.015, -0.53, 0.04);
    armGroup.add(hand);

    root.add(armGroup);
  });

  // --- 5. Jambes & Pieds ---
  const legMat = equipped.legs
    ? new THREE.MeshStandardMaterial({
        color: parseColor(equipped.legs.colorHex, '#1D1E26'),
        roughness: 0.72,
        metalness: 0.05,
      })
    : skinMat;

  [-1, 1].forEach((side) => {
    const thighRadiusTop = isWoman ? 0.082 : 0.086;
    const thighRadiusBot = isWoman ? 0.056 : 0.06;
    const thigh = new THREE.Mesh(
      buildLimb(equipped.legs ? thighRadiusTop + 0.012 : thighRadiusTop, equipped.legs ? thighRadiusBot + 0.012 : thighRadiusBot, 0.39),
      legMat
    );
    thigh.position.set(side * hipX, 0.59, 0);
    root.add(thigh);

    // Short de bain beige sur haut de cuisse pour l'homme en mode maillot
    if (!isWoman && !equipped.legs) {
      const shortLeg = new THREE.Mesh(buildLimb(0.094, 0.088, 0.16), swimsuitMat);
      shortLeg.position.set(side * hipX, 0.71, 0);
      root.add(shortLeg);
    }

    const calf = new THREE.Mesh(
      buildLimb(equipped.legs ? 0.064 : 0.053, equipped.legs ? 0.052 : 0.036, 0.38),
      legMat
    );
    calf.position.set(side * hipX, 0.22, -0.005);
    root.add(calf);

    // Pieds ou Bottes/Chaussures
    const footMat = equipped.feet
      ? new THREE.MeshStandardMaterial({
          color: parseColor(equipped.feet.colorHex, '#18181D'),
          roughness: 0.32,
          metalness: 0.22,
        })
      : skinMat;

    const isBoots = Boolean(equipped.feet && /botte|boot/i.test(equipped.feet.label));
    if (isBoots) {
      const shaft = new THREE.Mesh(buildLimb(0.062, 0.048, 0.3), footMat);
      shaft.position.set(side * hipX, 0.18, -0.004);
      root.add(shaft);
    } else if (equipped.feet) {
      const ankleShoe = new THREE.Mesh(buildLimb(0.046, 0.044, 0.09), footMat);
      ankleShoe.position.set(side * hipX, 0.07, 0);
      root.add(ankleShoe);
    }

    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.048, 0.175), footMat);
    foot.position.set(side * hipX, 0.025, 0.048);
    root.add(foot);
  });

  // --- 6. Vêtements 3D additionnels (Tête / Cou / Torse / Jupe) ---
  if (equipped.head) {
    const hatMat = new THREE.MeshStandardMaterial({
      color: parseColor(equipped.head.colorHex, '#C19A6B'),
      roughness: 0.74,
      metalness: 0.05,
    });
    const hatGroup = new THREE.Group();
    hatGroup.position.set(0, 1.64, -0.01);
    hatGroup.rotation.x = -0.08;
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.012, 32), hatMat);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.098, 0.116, 0.11, 28), hatMat);
    crown.position.y = 0.055;
    const ribbon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.117, 0.119, 0.022, 28),
      new THREE.MeshStandardMaterial({ color: new THREE.Color('#19191F'), roughness: 0.45 })
    );
    ribbon.position.y = 0.018;
    hatGroup.add(brim, crown, ribbon);
    root.add(hatGroup);
  }

  if (equipped.neck) {
    const scarfMat = new THREE.MeshStandardMaterial({
      color: parseColor(equipped.neck.colorHex, '#E292A6'),
      roughness: 0.78,
      metalness: 0.04,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.028, 16, 28), scarfMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 1.36, 0.01);
    const drape = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.24, 0.028), scarfMat);
    drape.position.set(0.032, 1.22, 0.105);
    drape.rotation.x = -0.08;
    drape.rotation.z = -0.08;
    root.add(ring, drape);
  }

  if (equipped.torso) {
    const jacketMat = new THREE.MeshStandardMaterial({
      color: parseColor(equipped.torso.colorHex, '#2B3146'),
      roughness: 0.65,
      metalness: 0.08,
    });
    const jacket = new THREE.Mesh(buildSculptedTorso(morphology, 0.018), jacketMat);
    jacket.position.set(0, 0.75, 0);
    root.add(jacket);

    // Manches de la veste
    [-1, 1].forEach((side) => {
      const sleeveGroup = new THREE.Group();
      sleeveGroup.position.set(side * shoulderX, 1.28, 0);
      sleeveGroup.rotation.z = side * 0.11;
      const sleeveUpper = new THREE.Mesh(buildLimb(0.058, 0.049, 0.27), jacketMat);
      sleeveUpper.position.set(0, -0.14, 0);
      const sleeveLower = new THREE.Mesh(buildLimb(0.047, 0.039, 0.22), jacketMat);
      sleeveLower.position.set(side * 0.01, -0.37, 0.022);
      sleeveLower.rotation.x = -0.1;
      sleeveGroup.add(sleeveUpper, sleeveLower);
      root.add(sleeveGroup);
    });
  }

  if (equipped.legs && /jupe|robe|skirt|dress/i.test(equipped.legs.label)) {
    const skirtMat = new THREE.MeshStandardMaterial({
      color: parseColor(equipped.legs.colorHex, '#2E2A33'),
      roughness: 0.58,
      metalness: 0.08,
    });
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.23, 0.44, 28), skirtMat);
    skirt.scale.set(1.04, 1, 0.74);
    skirt.position.set(0, 0.58, 0);
    root.add(skirt);
  }

  // --- 7. Plateau studio 360° au sol ---
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.32, 0.35, 48),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#E292A6'), side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.002;
  const frontMarker = new THREE.Mesh(
    new THREE.SphereGeometry(0.024, 12, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#E292A6') })
  );
  frontMarker.position.set(0, 0.008, 0.335);
  root.add(ring, frontMarker);
}

/**
 * Vrai modèle humain 3D volumétrique rendu en temps réel via Three.js WebGL sur Web.
 */
export function Body3DViewport({ rotationDeg, morphology, skinToneHex, equipped }: Body3DViewportProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const avatarGroupRef = useRef<THREE.Group | null>(null);
  const targetRadRef = useRef((rotationDeg * Math.PI) / 180);
  const [webglFailed, setWebglFailed] = useState(false);

  // Mettre à jour l'angle cible à chaque mouvement de la roulette ou glissement
  useEffect(() => {
    // Choisir le plus court chemin angulaire tout en restant fluide à 360°
    const desired = (rotationDeg * Math.PI) / 180;
    const current = targetRadRef.current;
    const twoPi = Math.PI * 2;
    let diff = ((desired - current) % twoPi + twoPi) % twoPi;
    if (diff > Math.PI) diff -= twoPi;
    targetRadRef.current = current + diff;
  }, [rotationDeg]);

  // Initialiser le moteur WebGL Three.js une seule fois
  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas || typeof window === 'undefined') return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    } catch {
      setWebglFailed(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(34, 3 / 4, 0.1, 20);
    camera.position.set(0, 0.94, 3.05);
    camera.lookAt(0, 0.88, 0);

    const hemi = new THREE.HemisphereLight('#FFF8F0', '#161622', 1.15);
    const keyLight = new THREE.DirectionalLight('#FFF5EA', 1.45);
    keyLight.position.set(1.8, 2.6, 2.4);
    const rimLight = new THREE.DirectionalLight('#E292A6', 0.95);
    rimLight.position.set(-2.0, 1.8, -1.6);
    const fillLight = new THREE.DirectionalLight('#B9C4E8', 0.45);
    fillLight.position.set(-1.5, 0.8, 1.8);
    scene.add(hemi, keyLight, rimLight, fillLight);

    const avatarGroup = new THREE.Group();
    avatarGroupRef.current = avatarGroup;
    scene.add(avatarGroup);
    populateAvatarGroup(avatarGroup, morphology, skinToneHex, equipped);

    const updateSize = () => {
      const rect = host.getBoundingClientRect();
      const w = Math.max(120, Math.round(rect.width));
      const h = Math.max(160, Math.round(rect.height));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    updateSize();

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    resizeObserver?.observe(host);

    let rafId = 0;
    const tick = () => {
      const g = avatarGroupRef.current;
      if (g) {
        g.rotation.y += (targetRadRef.current - g.rotation.y) * 0.18;
      }
      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      renderer.dispose();
    };
  }, []);

  // Reconstruire uniquement la géométrie habillée quand morphologie, carnation ou tenues changent
  useEffect(() => {
    if (!avatarGroupRef.current) return;
    populateAvatarGroup(avatarGroupRef.current, morphology, skinToneHex, equipped);
  }, [morphology, skinToneHex, equipped]);

  if (webglFailed) {
    return <SvgFallbackViewport rotationDeg={rotationDeg} morphology={morphology} skinToneHex={skinToneHex} equipped={equipped} />;
  }

  return (
    <View style={styles.root}>
      {createElement(
        'div',
        {
          ref: hostRef,
          style: { width: '100%', height: '100%', position: 'relative' },
        },
        createElement('canvas', {
          ref: canvasRef,
          style: { width: '100%', height: '100%', display: 'block' },
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    height: '100%',
  },
});
