import { useEffect, useRef } from 'react'
import type { Circle, CircleMarker, Map as LeafletMap } from 'leaflet'

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
// OpenStreetMap's tile policy: attribution must be visible. rel and target keep the app's page open and send no opener.
const ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
const ZOOM = 15

interface Layers {
  map: LeafletMap
  dot: CircleMarker
  accuracy: Circle
}

/**
 * A small map with one dot and the accuracy circle. Leaflet and its style sheet load only when a map is first shown, so the rest of the app stays small.
 * shortcut: free OpenStreetMap tiles have no uptime promise; if they are blocked or slow the Google Maps link still works. Switch provider if traffic grows.
 */
export default function LiveMap({ lat, lng, accuracyM, label, className = '' }: { lat: number; lng: number; accuracyM: number | null; label: string; className?: string }) {
  const element = useRef<HTMLDivElement>(null)
  const layers = useRef<Layers>(null)
  const latest = useRef({ lat, lng, accuracyM })

  useEffect(() => {
    latest.current = { lat, lng, accuracyM }
    const shown = layers.current
    if (!shown) return // the map is still loading; it starts from `latest`
    shown.dot.setLatLng([lat, lng])
    shown.accuracy.setLatLng([lat, lng])
    shown.accuracy.setRadius(accuracyM ?? 0)
    shown.map.setView([lat, lng], shown.map.getZoom())
  }, [lat, lng, accuracyM])

  useEffect(() => {
    let gone = false
    let map: LeafletMap | undefined
    void Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([leaflet]) => {
      if (gone || !element.current) return
      const L = 'default' in leaflet && leaflet.default ? leaflet.default : leaflet
      const { lat, lng, accuracyM } = latest.current
      map = L.map(element.current, { center: [lat, lng], zoom: ZOOM, scrollWheelZoom: false })
      map.attributionControl.setPrefix(false)
      L.tileLayer(TILES, { maxZoom: 18, attribution: ATTRIBUTION }).addTo(map)
      const accuracy = L.circle([lat, lng], { radius: accuracyM ?? 0, weight: 1, color: '#c2410c', fillOpacity: 0.12 }).addTo(map)
      const dot = L.circleMarker([lat, lng], { radius: 8, color: '#ffffff', weight: 3, fillColor: '#c2410c', fillOpacity: 1 }).addTo(map)
      layers.current = { map, dot, accuracy }
    })
    return () => {
      gone = true
      layers.current = null
      map?.remove()
    }
  }, [])

  return <div ref={element} role="region" aria-label={label} className={`relative z-0 h-32 w-full overflow-hidden rounded-2xl bg-surface-muted ${className}`} />
}
