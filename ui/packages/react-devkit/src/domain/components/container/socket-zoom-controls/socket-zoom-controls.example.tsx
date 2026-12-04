/**
 * Runnable example for SocketZoomControls.
 */
import type { Zoom } from '@tetherto/mdk-react-devkit'
import { DEFAULT_ZOOM, SocketZoomControls } from '@tetherto/mdk-react-devkit'
import { useState } from 'react'

export const SocketZoomControlsExample = () => {
  const [zoom, setZoom] = useState<Zoom>(DEFAULT_ZOOM)
  return <SocketZoomControls zoom={zoom} onZoomChange={setZoom} />
}
