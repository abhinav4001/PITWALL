import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'

interface Point2D {
  x: number
  y: number
}

interface Point3D {
  x: number
  y: number
  z: number
}

function sampleSvgPath(svgPath: string, samples = 140): Point2D[] {
  if (typeof document === 'undefined' || !svgPath.trim()) return []
  try {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', svgPath)
    svg.appendChild(path)
    const total = path.getTotalLength()
    if (!Number.isFinite(total) || total <= 0) return []
    const pts: Point2D[] = []
    for (let i = 0; i < samples; i++) {
      const pt = path.getPointAtLength((i / samples) * total)
      pts.push({ x: pt.x, y: pt.y })
    }
    return pts
  } catch {
    return []
  }
}

function normalizeLoop(points: Point2D[]): Point2D[] {
  if (points.length < 4) return []
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const p of points) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  const w = Math.max(1, maxX - minX)
  const h = Math.max(1, maxY - minY)
  const scale = 1.72 / Math.max(w, h)
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  return points.map((p) => ({
    x: (p.x - cx) * scale,
    y: -(p.y - cy) * scale,
  }))
}

function buildTrackExtrudeGeometry(loop: Point2D[], halfWidth = 0.036): THREE.BufferGeometry {
  const n = loop.length
  const outer: THREE.Vector2[] = []
  const inner: THREE.Vector2[] = []

  for (let i = 0; i < n; i++) {
    const prev = loop[(i - 1 + n) % n]
    const curr = loop[i]
    const next = loop[(i + 1) % n]

    const dx1 = curr.x - prev.x
    const dy1 = curr.y - prev.y
    const len1 = Math.hypot(dx1, dy1) || 1
    const nx1 = -dy1 / len1
    const ny1 = dx1 / len1

    const dx2 = next.x - curr.x
    const dy2 = next.y - curr.y
    const len2 = Math.hypot(dx2, dy2) || 1
    const nx2 = -dy2 / len2
    const ny2 = dx2 / len2

    let mx = nx1 + nx2
    let my = ny1 + ny2
    const mlen = Math.hypot(mx, my)
    if (mlen < 1e-4) {
      mx = nx1
      my = ny1
    } else {
      mx /= mlen
      my /= mlen
    }

    const dot = Math.max(0.45, mx * nx1 + my * ny1)
    const offset = Math.min(halfWidth * 1.8, halfWidth / dot)

    outer.push(new THREE.Vector2(curr.x + mx * offset, curr.y + my * offset))
    inner.push(new THREE.Vector2(curr.x - mx * offset, curr.y - my * offset))
  }

  const shape = new THREE.Shape(outer)
  const hole = new THREE.Path(inner.reverse())
  shape.holes.push(hole)

  return new THREE.ExtrudeGeometry(shape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.01,
    bevelSegments: 2,
    curveSegments: 1,
  })
}

/**
 * HeroCircuit3D:
 * - At rest: crisp flat 2D vector circuit layout with start/finish marker.
 * - On cursor hover/move: two-stage damped lerping smoothly elevates the track
 *   into a Three.js ExtrudeGeometry 3D ribbon with side-wall depth, soft cast
 *   ground shadow, localized cyan rim glow, and +-8.5deg pitch/yaw tilt.
 * - Falls back cleanly to CSS-3D / flat 2D if WebGL is unavailable.
 */
export function HeroCircuit3D({
  svgPath,
  startFinish,
  points3d,
  outlinePoints,
  circuitName,
  viewBox = '0 0 1000 1000',
}: {
  svgPath: string
  startFinish?: Point2D | null
  points3d?: Point3D[] | null
  outlinePoints?: Point2D[] | null
  circuitName: string
  viewBox?: string
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasHostRef = useRef<HTMLDivElement | null>(null)
  const svgLayerRef = useRef<HTMLDivElement | null>(null)
  const cssFallbackRef = useRef<HTMLDivElement | null>(null)
  const [webglActive, setWebglActive] = useState(true)

  const motionRef = useRef({
    targetHover: 0,
    targetX: 0,
    targetY: 0,
    hover: 0,
    x: 0,
    y: 0,
  })

  const resolved2D = useMemo(() => {
    if (svgPath && svgPath.trim().length > 0) {
      return {
        path: svgPath,
        sf: startFinish ?? null,
        vb: viewBox,
      }
    }
    if (outlinePoints && outlinePoints.length >= 4) {
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      for (const p of outlinePoints) {
        if (p.x < minX) minX = p.x
        if (p.x > maxX) maxX = p.x
        if (p.y < minY) minY = p.y
        if (p.y > maxY) maxY = p.y
      }
      const w = Math.max(1, maxX - minX)
      const h = Math.max(1, maxY - minY)
      const pad = 80
      const scale = Math.min((1000 - pad * 2) / w, (1000 - pad * 2) / h)
      const ox = (1000 - w * scale) / 2
      const oy = (1000 - h * scale) / 2
      const pts = outlinePoints.map((p) => ({
        x: Number((ox + (p.x - minX) * scale).toFixed(1)),
        y: Number((oy + (p.y - minY) * scale).toFixed(1)),
      }))
      const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') + ' Z'
      return { path: d, sf: pts[0], vb: '0 0 1000 1000' }
    }
    return { path: '', sf: null, vb: viewBox }
  }, [outlinePoints, svgPath, startFinish, viewBox])

  const loop2D = useMemo(() => {
    if (points3d && points3d.length >= 12) {
      return normalizeLoop(points3d.map((p) => ({ x: p.x, y: p.y })))
    }
    const sampled = sampleSvgPath(resolved2D.path, 140)
    if (sampled.length >= 12) {
      return normalizeLoop(sampled)
    }
    if (outlinePoints && outlinePoints.length >= 12) {
      return normalizeLoop(outlinePoints)
    }
    return []
  }, [points3d, resolved2D.path, outlinePoints])

  useEffect(() => {
    const el = containerRef.current
    const host = canvasHostRef.current
    if (!el || !host || loop2D.length < 12) return

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let renderer: THREE.WebGLRenderer | null = null
    let scene: THREE.Scene | null = null
    let camera: THREE.PerspectiveCamera | null = null
    let trackGroup: THREE.Group | null = null
    let trackMesh: THREE.Mesh | null = null
    let shadowMesh: THREE.Mesh | null = null
    let sfMarker: THREE.Mesh | null = null
    let trackGeo: THREE.BufferGeometry | null = null
    let shadowGeo: THREE.BufferGeometry | null = null
    let sfGeo: THREE.BufferGeometry | null = null
    const materials: THREE.Material[] = []

    if (!reduced) {
      try {
        renderer = new THREE.WebGLRenderer({
          alpha: true,
          antialias: true,
          powerPreference: 'high-performance',
        })
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
        renderer.setClearColor(0x000000, 0)
        const rect = host.getBoundingClientRect()
        renderer.setSize(Math.max(1, rect.width), Math.max(1, rect.height), false)
        renderer.domElement.style.width = '100%'
        renderer.domElement.style.height = '100%'
        renderer.domElement.style.display = 'block'
        host.innerHTML = ''
        host.appendChild(renderer.domElement)

        scene = new THREE.Scene()
        camera = new THREE.PerspectiveCamera(
          34,
          Math.max(1, rect.width) / Math.max(1, rect.height),
          0.1,
          20,
        )
        camera.position.set(0, 0, 3.45)

        const ambient = new THREE.AmbientLight(0xffffff, 0.85)
        scene.add(ambient)

        const keyLight = new THREE.DirectionalLight(0xffffff, 1.35)
        keyLight.position.set(1.8, 2.5, 3.2)
        scene.add(keyLight)

        const cyanRim = new THREE.DirectionalLight(0x02d2e3, 1.15)
        cyanRim.position.set(-2.2, -1.6, 1.4)
        scene.add(cyanRim)

        trackGroup = new THREE.Group()
        scene.add(trackGroup)

        trackGeo = buildTrackExtrudeGeometry(loop2D, 0.036)
        const topMat = new THREE.MeshStandardMaterial({
          color: 0x090a0b,
          roughness: 0.35,
          metalness: 0.25,
        })
        const sideMat = new THREE.MeshStandardMaterial({
          color: 0x02d2e3,
          emissive: 0x014e57,
          emissiveIntensity: 0.45,
          roughness: 0.28,
          metalness: 0.55,
        })
        materials.push(topMat, sideMat)
        trackMesh = new THREE.Mesh(trackGeo, [topMat, sideMat])
        trackGroup.add(trackMesh)

        // Soft cast shadow mesh underneath on the ground plane
        shadowGeo = buildTrackExtrudeGeometry(loop2D, 0.044)
        const shadowMat = new THREE.MeshBasicMaterial({
          color: 0x090a0b,
          transparent: true,
          opacity: 0.0,
          depthWrite: false,
        })
        materials.push(shadowMat)
        shadowMesh = new THREE.Mesh(shadowGeo, shadowMat)
        shadowMesh.position.set(0, 0, -0.02)
        shadowMesh.scale.set(1, 1, 0.01)
        trackGroup.add(shadowMesh)

        // Start/Finish cyan beacon on the ribbon
        sfGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.19, 18)
        sfGeo.rotateX(Math.PI / 2)
        const sfMat = new THREE.MeshStandardMaterial({
          color: 0x02d2e3,
          emissive: 0x02d2e3,
          emissiveIntensity: 0.65,
          roughness: 0.2,
        })
        materials.push(sfMat)
        sfMarker = new THREE.Mesh(sfGeo, sfMat)
        sfMarker.position.set(loop2D[0].x, loop2D[0].y, 0.09)
        trackGroup.add(sfMarker)

        setWebglActive(true)
      } catch {
        renderer = null
        setWebglActive(false)
      }
    }

    let rafId = 0
    let last = performance.now()

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const m = motionRef.current

      // Two-stage exponential damping (60fps smooth, zero jitter)
      const k = 1 - Math.exp(-8.5 * dt)
      m.hover += (m.targetHover - m.hover) * k
      m.x += (m.targetX - m.x) * k
      m.y += (m.targetY - m.y) * k

      const h = m.hover
      const rxDeg = -m.y * 8.5 * h + 22 * h
      const ryDeg = m.x * 8.5 * h

      if (svgLayerRef.current) {
        const svgFade = renderer ? Math.max(0, 1 - h * 2.8) : 1
        svgLayerRef.current.style.opacity = svgFade.toFixed(3)
      }

      if (renderer && scene && camera && trackGroup && trackMesh && shadowMesh && sfMarker) {
        host.style.opacity = Math.min(1, h * 2.8).toFixed(3)
        trackGroup.rotation.x = THREE.MathUtils.degToRad(-rxDeg)
        trackGroup.rotation.y = THREE.MathUtils.degToRad(ryDeg)

        const extrudeScale = 0.08 + 0.92 * h
        trackMesh.scale.set(1, 1, extrudeScale)
        trackMesh.position.z = 0.12 * h

        sfMarker.scale.set(1, 1, extrudeScale)
        sfMarker.position.z = 0.12 * h + 0.08 * extrudeScale

        shadowMesh.position.set(-m.x * 0.06 * h, -0.08 * h, -0.06 * h)
        const shadowMat = shadowMesh.material as THREE.MeshBasicMaterial
        shadowMat.opacity = 0.22 * h

        renderer.render(scene, camera)
      } else if (cssFallbackRef.current) {
        cssFallbackRef.current.style.transform = `perspective(900px) rotateX(${rxDeg.toFixed(2)}deg) rotateY(${ryDeg.toFixed(2)}deg) translate3d(0, ${(-14 * h).toFixed(1)}px, 0)`
      }

      const settled =
        Math.abs(m.targetHover - m.hover) < 0.002 &&
        Math.abs(m.targetX - m.x) < 0.002 &&
        Math.abs(m.targetY - m.y) < 0.002 &&
        m.targetHover === 0 &&
        m.hover < 0.002

      if (!settled) {
        rafId = requestAnimationFrame(renderFrame)
      } else {
        rafId = 0
      }
    }

    const startLoop = () => {
      if (reduced) return
      if (!rafId) {
        last = performance.now()
        rafId = requestAnimationFrame(renderFrame)
      }
    }

    const onResize = () => {
      if (!renderer || !camera || !host) return
      const rect = host.getBoundingClientRect()
      const w = Math.max(1, rect.width)
      const h = Math.max(1, rect.height)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h, false)
      startLoop()
    }

    const onEnter = () => {
      motionRef.current.targetHover = 1
      startLoop()
    }
    const onMove = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect()
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1
      motionRef.current.targetHover = 1
      motionRef.current.targetX = Math.max(-1, Math.min(1, nx))
      motionRef.current.targetY = Math.max(-1, Math.min(1, ny))
      startLoop()
    }
    const onLeave = () => {
      motionRef.current.targetHover = 0
      motionRef.current.targetX = 0
      motionRef.current.targetY = 0
      startLoop()
    }
    const onClick = () => {
      if (window.matchMedia('(hover: none)').matches) {
        motionRef.current.targetHover = motionRef.current.targetHover > 0.5 ? 0 : 1
        startLoop()
      }
    }

    el.addEventListener('pointerenter', onEnter)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerleave', onLeave)
    el.addEventListener('click', onClick)
    window.addEventListener('resize', onResize)

    return () => {
      cancelAnimationFrame(rafId)
      el.removeEventListener('pointerenter', onEnter)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('click', onClick)
      window.removeEventListener('resize', onResize)
      trackGeo?.dispose()
      shadowGeo?.dispose()
      sfGeo?.dispose()
      for (const mat of materials) mat.dispose()
      renderer?.dispose()
      if (host) host.innerHTML = ''
    }
  }, [loop2D])

  return (
    <div
      ref={containerRef}
      className="relative w-full max-w-[380px] aspect-square select-none cursor-pointer"
      title="Hover to elevate circuit in 3D"
    >
      {/* WebGL Three.js ExtrudeGeometry Layer */}
      <div
        ref={canvasHostRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0"
      />

      {/* Crisp Flat 2D Vector Layer (at rest & reduced-motion / fallback) */}
      <div
        ref={svgLayerRef}
        className="relative w-full h-full will-change-transform"
      >
        <div
          ref={webglActive ? undefined : cssFallbackRef}
          className="relative w-full h-full will-change-transform"
        >
          <svg
            viewBox={resolved2D.vb}
            role="img"
            aria-label={`${circuitName} track layout`}
            className="w-full h-full"
          >
            <path
              d={resolved2D.path}
              fill="none"
              stroke="#dfe5e9"
              strokeWidth="36"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <path
              d={resolved2D.path}
              fill="none"
              stroke="#090a0b"
              strokeWidth="14"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {resolved2D.sf && (
              <circle
                cx={resolved2D.sf.x}
                cy={resolved2D.sf.y}
                r="18"
                fill="#02d2e3"
                stroke="#090a0b"
                strokeWidth="6"
              />
            )}
          </svg>
        </div>
      </div>
    </div>
  )
}
