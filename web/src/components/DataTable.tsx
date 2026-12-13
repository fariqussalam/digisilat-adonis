import { useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import DataTableBase, { type TableColumn } from 'react-data-table-component'

export type { TableColumn }

interface DataTableProps<T> {
  columns: TableColumn<T>[]
  data: T[]
  keyField: keyof T & string
  searchable?: boolean
  searchPlaceholder?: string
  searchText?: (row: T) => string
  defaultSortFieldId?: string | number
  defaultSortAsc?: boolean
  paginationPerPage?: number
  paginationRowsPerPageOptions?: number[]
  showRowsPerPage?: boolean
  actions?: ReactNode
  dense?: boolean
  noDataText?: string
  className?: string
  striped?: boolean
}

export function DataTable<T>({
  columns,
  data,
  keyField,
  searchable = true,
  searchPlaceholder = 'Cari…',
  searchText,
  defaultSortFieldId,
  defaultSortAsc = true,
  paginationPerPage = 10,
  paginationRowsPerPageOptions = [10, 25, 50, 100],
  showRowsPerPage = false,
  actions,
  dense = false,
  noDataText = 'Tidak ada data.',
  className,
  striped = true,
}: DataTableProps<T>) {
  const [query, setQuery] = useState('')
  const searchId = useId().replaceAll(':', '')

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return data
    if (searchText) return data.filter((row) => searchText(row).toLowerCase().includes(needle))

    return data.filter((row) =>
      Object.values(row as Record<string, unknown>).some((value) => {
        if (value === null || value === undefined) return false
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          return String(value).toLowerCase().includes(needle)
        }
        return false
      }),
    )
  }, [data, query, searchText])

  const toolbar = searchable ? (
    <div className="digisilat-table-toolbar">
      <label className="mb-0 text-muted small" htmlFor={searchId}>
        Cari
      </label>
      <input
        id={searchId}
        type="search"
        className="form-control form-control-sm"
        placeholder={searchPlaceholder}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
    </div>
  ) : null

  return (
    <div className={['digisilat-datatable', className].filter(Boolean).join(' ')}>
      {searchable || actions ? (
        <div className="digisilat-table-top">
          {toolbar}
          {actions}
        </div>
      ) : null}
      <DataTableBase<T>
        columns={columns}
        data={filtered}
        keyField={keyField}
        striped={striped}
        highlightOnHover
        responsive
        dense={dense}
        pagination
        paginationPerPage={paginationPerPage}
        paginationRowsPerPageOptions={paginationRowsPerPageOptions}
        paginationComponentOptions={{
          rowsPerPageText: 'Baris per halaman',
          rangeSeparatorText: 'dari',
          selectAllRowsItem: false,
          noRowsPerPage: !showRowsPerPage,
        }}
        defaultSortFieldId={defaultSortFieldId}
        defaultSortAsc={defaultSortAsc}
        noDataComponent={<span className="py-3 d-inline-block">{noDataText}</span>}
      />
    </div>
  )
}
