import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ExportButton } from '../export-button'

vi.mock('@primitives', () => ({
  Button: ({ children, disabled, loading, icon, className }: any) => (
    <button
      type="button"
      data-testid="export-trigger-button"
      data-disabled={String(disabled)}
      data-loading={String(Boolean(loading))}
      data-class={className}
    >
      <span data-testid="export-icon">{icon}</span>
      {children}
    </button>
  ),
  DropdownMenu: {
    Root: ({ children }: any) => <div data-testid="dropdown-root">{children}</div>,
    Trigger: ({ children, asChild }: any) =>
      asChild ? (
        <span data-testid="dropdown-trigger">{children}</span>
      ) : (
        <button data-testid="dropdown-trigger">{children}</button>
      ),
    Content: ({ children, align, size, alignWidth, sideOffset, className }: any) => (
      <div
        data-testid="dropdown-content"
        data-align={align}
        data-size={size}
        data-align-width={String(Boolean(alignWidth))}
        data-side-offset={sideOffset}
        data-class={className}
      >
        {children}
      </div>
    ),
    Item: ({ children, onSelect }: any) => (
      <div data-testid="dropdown-item" role="menuitem" onClick={() => onSelect?.()}>
        {children}
      </div>
    ),
  },
}))

vi.mock('@radix-ui/react-icons', () => ({
  DownloadIcon: ({ className }: any) => <svg data-testid="download-icon" data-class={className} />,
  ChevronDownIcon: () => <svg data-testid="chevron-icon" />,
}))

describe('ExportButton', () => {
  describe('rendering', () => {
    it('renders the dropdown root, trigger, and content', () => {
      render(<ExportButton onExport={vi.fn()} />)

      expect(screen.getByTestId('dropdown-root')).toBeInTheDocument()
      expect(screen.getByTestId('dropdown-trigger')).toBeInTheDocument()
      expect(screen.getByTestId('dropdown-content')).toBeInTheDocument()
    })

    it('renders the download and chevron icons', () => {
      render(<ExportButton onExport={vi.fn()} />)

      expect(screen.getByTestId('download-icon')).toBeInTheDocument()
      expect(screen.getByTestId('chevron-icon')).toBeInTheDocument()
    })

    it('puts the icon and label in one segment and the chevron in its own', () => {
      render(<ExportButton onExport={vi.fn()} />)

      const main = screen.getByTestId('download-icon').parentElement
      expect(main).toHaveClass('mdk-export-button__main')
      expect(main).toHaveTextContent('Export')
      expect(screen.getByTestId('chevron-icon').parentElement).toHaveClass(
        'mdk-export-button__chevron',
      )
    })

    it('opens the menu at the start, as wide as the button, at the default size', () => {
      render(<ExportButton onExport={vi.fn()} />)

      const content = screen.getByTestId('dropdown-content')
      expect(content).toHaveAttribute('data-align', 'start')
      expect(content).toHaveAttribute('data-align-width', 'true')
      expect(content).toHaveAttribute('data-side-offset', '6')
      expect(content).not.toHaveAttribute('data-size')
      expect(content).toHaveAttribute('data-class', 'mdk-export-button__menu')
    })
  })

  describe('label prop', () => {
    it('defaults the label to "Export"', () => {
      render(<ExportButton onExport={vi.fn()} />)

      expect(screen.getByText('Export')).toBeInTheDocument()
    })

    it('uses a custom label when provided', () => {
      render(<ExportButton onExport={vi.fn()} label="Download" />)

      expect(screen.getByText('Download')).toBeInTheDocument()
      expect(screen.queryByText('Export')).not.toBeInTheDocument()
    })
  })

  describe('disabled prop', () => {
    it('defaults disabled to false', () => {
      render(<ExportButton onExport={vi.fn()} />)

      expect(screen.getByTestId('export-trigger-button')).toHaveAttribute('data-disabled', 'false')
    })

    it('passes disabled=true through', () => {
      render(<ExportButton onExport={vi.fn()} disabled />)

      expect(screen.getByTestId('export-trigger-button')).toHaveAttribute('data-disabled', 'true')
    })
  })

  describe('className prop', () => {
    it('omits user className from the trigger when not provided', () => {
      render(<ExportButton onExport={vi.fn()} />)

      // 'mdk-export-button', filtered: ['mdk-export-button', undefined].filter(Boolean).join(' ')
      expect(screen.getByTestId('export-trigger-button')).toHaveAttribute(
        'data-class',
        'mdk-export-button',
      )
    })

    it('appends a custom className to the trigger', () => {
      render(<ExportButton onExport={vi.fn()} className="extra" />)

      expect(screen.getByTestId('export-trigger-button')).toHaveAttribute(
        'data-class',
        'mdk-export-button extra',
      )
    })
  })

  describe('formats prop', () => {
    it('renders the default csv and json items when formats is not provided', () => {
      render(<ExportButton onExport={vi.fn()} />)

      const items = screen.getAllByTestId('dropdown-item')
      expect(items).toHaveLength(2)
      expect(items[0]).toHaveTextContent('Export as CSV')
      expect(items[1]).toHaveTextContent('Export as JSON')
    })

    it('renders a single item when only csv is requested', () => {
      render(<ExportButton onExport={vi.fn()} formats={['csv']} />)

      const items = screen.getAllByTestId('dropdown-item')
      expect(items).toHaveLength(1)
      expect(items[0]).toHaveTextContent('Export as CSV')
    })

    it('renders a single item when only json is requested', () => {
      render(<ExportButton onExport={vi.fn()} formats={['json']} />)

      const items = screen.getAllByTestId('dropdown-item')
      expect(items).toHaveLength(1)
      expect(items[0]).toHaveTextContent('Export as JSON')
    })

    it('renders no items when formats is an empty list', () => {
      render(<ExportButton onExport={vi.fn()} formats={[]} />)

      expect(screen.queryAllByTestId('dropdown-item')).toHaveLength(0)
    })

    it('preserves the order of the formats array', () => {
      render(<ExportButton onExport={vi.fn()} formats={['json', 'csv']} />)

      const items = screen.getAllByTestId('dropdown-item')
      expect(items[0]).toHaveTextContent('Export as JSON')
      expect(items[1]).toHaveTextContent('Export as CSV')
    })
  })

  describe('onExport', () => {
    it('fires onExport("csv") when the CSV item is selected', () => {
      const onExport = vi.fn()
      render(<ExportButton onExport={onExport} />)

      fireEvent.click(screen.getAllByTestId('dropdown-item')[0])

      expect(onExport).toHaveBeenCalledWith('csv')
    })

    it('fires onExport("json") when the JSON item is selected', () => {
      const onExport = vi.fn()
      render(<ExportButton onExport={onExport} />)

      fireEvent.click(screen.getAllByTestId('dropdown-item')[1])

      expect(onExport).toHaveBeenCalledWith('json')
    })

    it('fires onExport once per selection', () => {
      const onExport = vi.fn()
      render(<ExportButton onExport={onExport} />)

      fireEvent.click(screen.getAllByTestId('dropdown-item')[0])

      expect(onExport).toHaveBeenCalledTimes(1)
    })
  })

  describe('async onExport', () => {
    const trigger = () => screen.getByTestId('export-trigger-button')

    it('never shows the loading state for a synchronous handler', () => {
      render(<ExportButton onExport={vi.fn()} />)

      fireEvent.click(screen.getAllByTestId('dropdown-item')[0])

      expect(trigger()).toHaveAttribute('data-loading', 'false')
    })

    it('shows the loading state until the returned promise resolves', async () => {
      let resolve!: () => void
      const onExport = vi.fn(() => new Promise<void>((r) => (resolve = r)))
      render(<ExportButton onExport={onExport} />)

      fireEvent.click(screen.getAllByTestId('dropdown-item')[0])
      await waitFor(() => expect(trigger()).toHaveAttribute('data-loading', 'true'))

      await act(async () => resolve())
      expect(trigger()).toHaveAttribute('data-loading', 'false')
    })

    it('clears the loading state when the returned promise rejects', async () => {
      const onExport = vi.fn().mockRejectedValue(new Error('network down'))
      render(<ExportButton onExport={onExport} />)

      fireEvent.click(screen.getAllByTestId('dropdown-item')[1])

      await waitFor(() => expect(trigger()).toHaveAttribute('data-loading', 'false'))
      expect(onExport).toHaveBeenCalledWith('json')
    })
  })
})
