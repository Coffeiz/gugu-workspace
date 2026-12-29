import type { IconName } from '@/components/common/icons/iconRegistry'
import { downloadMermaidPng } from './mermaidPng'
import { openDiagramPreview } from './mermaidPreview'
import {
  bindChartControls,
  createChartControl,
  createChartControlIcon,
  createChartControls,
} from './controls'

export type MermaidInteractionLabels = {
  zoomOut: string
  zoomIn: string
  resetZoom: string
  showSource: string
  showDiagram: string
  expand: string
  downloadPng: string
  close: string
  previewTitle: string
  downloadFailed: string
  pngTooLarge: string
}

type MermaidBinding = { refresh: (labels: MermaidInteractionLabels) => void; cleanup: () => void }

const bindings = new WeakMap<HTMLElement, MermaidBinding>()
const MIN_SCALE = 0.5
const MAX_SCALE = 3

function makeButton(action: string, label: string, icon: IconName): HTMLButtonElement {
  return createChartControl({
    action,
    label,
    content: createChartControlIcon(icon),
    data: { mermaidAction: action },
  })
}

type ImageDiagram = {
  source: string
  copyLabel: string
  downloadLabel: string
  copy: () => void
  save: (format: 'svg' | 'png') => Promise<void>
}

export function bindImageDiagram(container: HTMLElement, labels: MermaidInteractionLabels, image: ImageDiagram) {
  const binding = new DiagramInteractionBinding(container, labels, image)
  return () => binding.cleanup()
}

class DiagramInteractionBinding implements MermaidBinding {
  private labels: MermaidInteractionLabels
  private scale = 1
  private offsetX = 0
  private offsetY = 0
  private dragging = false
  private startX = 0
  private startY = 0
  private startOffsetX = 0
  private startOffsetY = 0
  private closePreview: (() => void) | null = null
  private sourceView: HTMLPreElement | null = null
  private sourceVisible = false
  private originalSvgDisplay = ''

  constructor(private readonly container: HTMLElement, labels: MermaidInteractionLabels, private readonly image?: ImageDiagram) {
    this.labels = labels
    container.addEventListener('pointerdown', this.onPointerDown)
    container.addEventListener('pointermove', this.onPointerMove)
    container.addEventListener('pointerup', this.onPointerUp)
    container.addEventListener('pointercancel', this.onPointerUp)
    if (image) container.addEventListener('click', this.onImageClick)
    container.addEventListener('dblclick', this.onDoubleClick)
    this.refresh(labels)
  }

  refresh(labels: MermaidInteractionLabels): void {
    this.labels = labels
    const svg = this.getGraphic()
    if (!svg) return
    this.ensureControls()
    svg.style.transform = `translate(${this.offsetX}px, ${this.offsetY}px) scale(${this.scale})`
    svg.style.transformOrigin = 'center center'
    svg.style.cursor = this.dragging ? 'grabbing' : this.scale > 1 ? 'grab' : this.image ? 'zoom-in' : 'default'
  }

  cleanup(): void {
    const { container } = this
    container.removeEventListener('pointerdown', this.onPointerDown)
    container.removeEventListener('pointermove', this.onPointerMove)
    container.removeEventListener('pointerup', this.onPointerUp)
    container.removeEventListener('pointercancel', this.onPointerUp)
    container.removeEventListener('click', this.onImageClick)
    container.removeEventListener('dblclick', this.onDoubleClick)
    if (this.sourceVisible) this.setSourceVisible(false)
    this.sourceView?.remove()
    this.sourceView = null
    container.querySelector('.md-chart-controls--mermaid')?.remove()
    container.querySelector('.md-mermaid-status')?.remove()
    this.closePreview?.()
    this.closePreview = null
    bindings.delete(container)
  }

  private getGraphic(): SVGSVGElement | HTMLImageElement | null {
    return this.container.querySelector(this.image ? ':scope > button > img' : ':scope > svg')
  }

  private ensureControls(): void {
    let controls = this.container.querySelector<HTMLElement>('.md-chart-controls--mermaid')
    if (!controls) {
      controls = createChartControls(['md-chart-controls--mermaid'], [
        makeButton('zoom-out', this.labels.zoomOut, 'action.subtract'),
        makeButton('zoom-in', this.labels.zoomIn, 'action.add'),
        makeButton('reset', this.labels.resetZoom, 'action.reset-zoom'),
        makeButton('toggle-source', this.labels.showSource, 'action.source'),
        makeButton('expand', this.labels.expand, 'action.expand'),
        ...(this.image ? [
          makeButton('copy', this.image.copyLabel, 'action.copy'),
          makeButton('download-svg', this.image.downloadLabel, 'action.download-file'),
        ] : []),
        makeButton('download-png', this.labels.downloadPng, 'action.download-image'),
      ])
      controls.addEventListener('click', this.onControlClick)
      controls.addEventListener('dblclick', event => event.stopPropagation())
      this.container.append(controls)
    }
    bindChartControls(controls)
    const labels: Record<string, string> = {
      'zoom-out': this.labels.zoomOut,
      'zoom-in': this.labels.zoomIn,
      reset: this.labels.resetZoom,
      'toggle-source': this.sourceVisible ? this.labels.showDiagram : this.labels.showSource,
      expand: this.labels.expand,
      'download-png': this.labels.downloadPng,
    }
    controls.querySelectorAll<HTMLButtonElement>('[data-mermaid-action]').forEach(button => {
      const label = labels[button.dataset.mermaidAction || '']
      if (!label) return
      button.setAttribute('aria-label', label)
      button.title = label
      if (button.dataset.mermaidAction === 'toggle-source') {
        button.setAttribute('aria-pressed', String(this.sourceVisible))
        button.classList.toggle('active', this.sourceVisible)
      }
    })
  }

  private readonly onControlClick = (event: MouseEvent): void => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button')
    const action = button?.dataset.mermaidAction
    if (!action) return
    event.stopPropagation()
    this.applyAction(action)
  }

  private applyAction(action: string): void {
    if (action === 'zoom-out') this.scale = Math.max(MIN_SCALE, this.scale * 0.8)
    if (action === 'zoom-in') this.scale = Math.min(MAX_SCALE, this.scale * 1.25)
    if (action === 'reset') this.resetView()
    if (action === 'toggle-source') this.setSourceVisible(!this.sourceVisible)
    if (action === 'expand') this.openPreview()
    if (action === 'copy') this.image?.copy()
    if (action === 'download-svg') void this.image?.save('svg').catch(error => this.showError(error, this.container))
    if (action === 'download-png') {
      const svg = this.getGraphic()
      if (svg) void this.download(svg, this.container)
    }
    this.refresh(this.labels)
  }

  private resetView(): void {
    this.scale = 1
    this.offsetX = 0
    this.offsetY = 0
  }

  private setSourceVisible(visible: boolean): void {
    const svg = this.getGraphic()
    if (!svg) return
    if (!this.sourceView) {
      this.sourceView = document.createElement('pre')
      this.sourceView.className = 'md-mermaid-source-view'
      const code = document.createElement('code')
      code.textContent = this.source()
      this.sourceView.append(code)
      this.sourceView.style.display = 'none'
      this.container.append(this.sourceView)
      this.originalSvgDisplay = svg.style.display
    }
    this.sourceVisible = visible
    if (this.image && svg.parentElement) svg.parentElement.hidden = visible
    svg.style.display = visible ? 'none' : this.originalSvgDisplay
    this.sourceView.style.display = visible ? 'block' : 'none'
    const button = this.container.querySelector<HTMLButtonElement>(
      '.md-chart-controls--mermaid [data-mermaid-action="toggle-source"]',
    )
    if (button) {
      const label = visible ? this.labels.showDiagram : this.labels.showSource
      button.setAttribute('aria-label', label)
      button.title = label
      button.setAttribute('aria-pressed', String(visible))
      button.classList.toggle('active', visible)
    }
  }

  private openPreview(): void {
    const svg = this.getGraphic()
    if (!svg) return
    if (document.querySelector('.md-mermaid-dialog')) return
    this.closePreview = openDiagramPreview(svg, this.labels, this.source(), (clone, dialog) => {
      void this.download(clone, dialog)
    })
  }

  private source() {
    if (this.image) return this.image.source
    const source = this.container.dataset.source || ''
    try { return decodeURIComponent(source) } catch { return source }
  }

  private async download(svg: SVGSVGElement | HTMLImageElement, target: HTMLElement): Promise<void> {
    try {
      if (svg instanceof HTMLImageElement) await this.image?.save('png')
      else await downloadMermaidPng(svg)
      target.querySelector('.md-mermaid-status')?.remove()
    } catch (error) {
      this.showError(error, target)
    }
  }

  private showError(error: unknown, target: HTMLElement): void {
    const status = target.querySelector<HTMLElement>('.md-mermaid-status') || document.createElement('span')
    status.className = 'md-mermaid-status'
    status.setAttribute('role', 'status')
    status.textContent = error instanceof Error && error.message === 'png_too_large'
      ? this.labels.pngTooLarge
      : this.labels.downloadFailed
    if (!status.isConnected) target.append(status)
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (
      event.button !== 0
      || this.scale <= 1
      || (event.target as HTMLElement).closest('.md-chart-controls--mermaid, .md-mermaid-source-view')
    ) return
    event.preventDefault()
    window.getSelection()?.removeAllRanges()
    this.dragging = true
    this.startX = event.clientX
    this.startY = event.clientY
    this.startOffsetX = this.offsetX
    this.startOffsetY = this.offsetY
    this.container.setPointerCapture(event.pointerId)
    this.container.classList.add('md-mermaid-dragging')
    this.refresh(this.labels)
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.dragging) return
    this.offsetX = this.startOffsetX + event.clientX - this.startX
    this.offsetY = this.startOffsetY + event.clientY - this.startY
    this.refresh(this.labels)
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.dragging) return
    this.dragging = false
    if (this.container.hasPointerCapture(event.pointerId)) this.container.releasePointerCapture(event.pointerId)
    this.container.classList.remove('md-mermaid-dragging')
    this.refresh(this.labels)
  }

  private readonly onImageClick = (event: MouseEvent) => {
    if (this.scale <= 1 && (event.target as Element).closest('button') === this.getGraphic()?.parentElement)
      this.openPreview()
  }

  private readonly onDoubleClick = (): void => {
    this.resetView()
    this.refresh(this.labels)
  }
}

export function bindMermaidInteractions(container: HTMLElement, labels: MermaidInteractionLabels): void {
  const existing = bindings.get(container)
  if (existing) {
    existing.refresh(labels)
    return
  }
  const binding = new DiagramInteractionBinding(container, labels)
  bindings.set(container, binding)
}

export function cleanupMermaidInteractions(root: HTMLElement | null): void {
  if (!root) return
  const containers = root.matches('.md-mermaid')
    ? [root, ...root.querySelectorAll<HTMLElement>('.md-mermaid')]
    : [...root.querySelectorAll<HTMLElement>('.md-mermaid')]
  containers.forEach(container => bindings.get(container)?.cleanup())
}
