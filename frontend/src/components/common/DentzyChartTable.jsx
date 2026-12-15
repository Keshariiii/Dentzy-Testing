'use client';
import React from 'react';
import './DentzyChartTable.css';
import { DentzyKpiRow } from './DentzyCard';

const DEFAULT_STAGES = [
  { key: 'received', label: 'Received' },
  { key: 'design', label: 'Design' },
  { key: 'production', label: 'Production' },
  { key: 'qc', label: 'QC' },
  { key: 'dispatched', label: 'Dispatched' },
  { key: 'completed', label: 'Completed' },
];

/**
 * DentzyDataTable — Bounded 14px Card Table with optional 3-Metric KPI Rollup Strip
 *
 * @param {object} props
 * @param {Array<{label:string, value:React.ReactNode, valueColor?:string}>} [props.kpiItems]
 * @param {Array<{key:string, header:React.ReactNode, width?:string, align?:string, render:(row:any, idx:number)=>React.ReactNode}>} props.columns
 * @param {Array<any>} props.data
 * @param {function} [props.rowKey] - (row) => string
 * @param {function} [props.onRowClick] - (row) => void
 * @param {boolean}  [props.selectable=false]
 * @param {Array<string>} [props.selectedIds=[]]
 * @param {function} [props.onToggleSelect] - (id) => void
 * @param {function} [props.onToggleSelectAll] - () => void
 * @param {function} [props.renderMobileCard] - Optional (row, idx, meta) => React.ReactNode for <768px cards
 * @param {React.ReactNode} [props.footer]
 */
export function DentzyDataTable({
  kpiItems,
  columns = [],
  data = [],
  rowKey = (r) => r._id || r.id || r.caseId,
  onRowClick,
  selectable = false,
  selectedIds = [],
  onToggleSelect,
  onToggleSelectAll,
  renderMobileCard,
  footer,
}) {
  const allSelected = data.length > 0 && data.every((r) => selectedIds.includes(rowKey(r)));
  const hasMobileCards = typeof renderMobileCard === 'function';

  return (
    <div>
      {kpiItems && kpiItems.length > 0 && <DentzyKpiRow items={kpiItems} />}
      <div className={hasMobileCards ? 'dz-table-desktop-wrap dz-table-desktop-wrap--has-cards' : 'dz-table-desktop-wrap'}>
        <div className="dz-table-shell">
          <table className="dz-data-table">
            <thead>
              <tr>
                {selectable && (
                  <th style={{ width: '44px', textAlign: 'center', padding: '4px' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: '44px', minHeight: '44px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={onToggleSelectAll}
                        aria-label="Select all rows"
                        style={{ cursor: 'pointer', width: '16px', height: '16px', accentColor: '#1e5038' }}
                      />
                    </label>
                  </th>
                )}
                {columns.map((col) => (
                  <th
                    key={col.key}
                    style={{
                      width: col.width,
                      textAlign: col.align || 'left',
                    }}
                  >
                    {col.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((row, idx) => {
                const id = rowKey(row);
                const isSelected = selectable && selectedIds.includes(id);
                const rowBg = isSelected ? '#edf5f0' : idx % 2 === 0 ? '#ffffff' : '#f8faf9';

                return (
                  <tr
                    key={id || idx}
                    onClick={() => onRowClick?.(row)}
                    className={onRowClick ? 'dz-table-row--clickable' : ''}
                    style={{ background: rowBg }}
                  >
                    {selectable && (
                      <td
                        style={{ width: '44px', textAlign: 'center', padding: '4px' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <label style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: '44px', minHeight: '44px', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => onToggleSelect?.(id)}
                            aria-label={`Select row ${id}`}
                            style={{ cursor: 'pointer', width: '16px', height: '16px', accentColor: '#1e5038' }}
                          />
                        </label>
                      </td>
                    )}
                    {columns.map((col) => (
                      <td key={col.key} style={{ textAlign: col.align || 'left' }}>
                        {col.render ? col.render(row, idx) : row[col.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {hasMobileCards && (
        <div className="dz-table-mobile-cards">
          {selectable && data.length > 0 && (
            <label className="dz-mobile-select-all">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={onToggleSelectAll}
                aria-label="Select all rows"
                style={{ cursor: 'pointer', width: '18px', height: '18px', accentColor: '#1e5038' }}
              />
              <span>{allSelected ? 'Deselect all' : `Select all (${data.length})`}</span>
            </label>
          )}
          {data.map((row, idx) => {
            const id = rowKey(row);
            const isSelected = selectable && selectedIds.includes(id);
            return (
              <div
                key={id || idx}
                className={`dz-table-mobile-card ${isSelected ? 'dz-table-mobile-card--selected' : ''}`.trim()}
              >
                {renderMobileCard(row, idx, {
                  isSelected,
                  onToggleSelect: () => onToggleSelect?.(id),
                  onClick: onRowClick ? () => onRowClick(row) : undefined,
                })}
              </div>
            );
          })}
        </div>
      )}
      {footer}
    </div>
  );
}

/**
 * DentzyPipelineChart — Shared Horizontal Stage Progress Chart (static or interactive)
 */
export function DentzyPipelineChart({
  stage,
  stages = DEFAULT_STAGES,
  completed = false,
  onStepClick,
  disabled = false,
  numbered = false,
  className = '',
}) {
  const idx = completed ? stages.length - 1 : stages.findIndex((s) => s.key === stage);
  const clickable = typeof onStepClick === 'function' && !disabled;

  return (
    <div className={`dz-stage-chart ${className}`.trim()}>
      {stages.map((s, i) => {
        const isDone = completed || (idx !== -1 && i <= idx);
        const isCurrent = !completed && i === idx;
        const cls = [
          'dz-stage-node',
          isDone ? 'dz-stage-node--done' : '',
          isCurrent ? 'dz-stage-node--current' : '',
          clickable ? 'dz-stage-node--clickable' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const dotStyle = isDone && s.color ? { background: s.color } : undefined;
        const inner = (
          <>
            <div className={`dz-stage-dot ${numbered ? 'dz-stage-dot--numbered' : ''}`.trim()} style={dotStyle}>
              {numbered ? (i < idx || completed ? (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : i + 1) : null}
            </div>
            <span className="dz-stage-label">{s.label}</span>
          </>
        );

        return (
          <React.Fragment key={s.key}>
            {typeof onStepClick === 'function' ? (
              <button
                type="button"
                className={cls}
                disabled={disabled}
                onClick={() => onStepClick(s.key)}
                title={`Set stage to ${s.label}`}
              >
                {inner}
              </button>
            ) : (
              <div className={cls}>{inner}</div>
            )}
            {i < stages.length - 1 && (
              <div className={`dz-stage-line ${(completed || i < idx) ? 'dz-stage-line--done' : ''}`.trim()} />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

export default DentzyDataTable;
