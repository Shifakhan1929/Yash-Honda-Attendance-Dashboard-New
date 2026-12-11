import React from 'react';
import ReportingManagerSelect from './ReportingManagerSelect';
import { normalizeEmployeeAddress } from '../../utils/managerOptions';

/**
 * Shared 2-column row displaying Employee Address (smart single-line normalized input)
 * and Reporting Manager (strictly populated from User Groups -> Manager Group).
 */
export default function AddressReportingRow({
  CellComponent,
  inputClassName = '',
  address = '',
  reportingManager = '',
  reportingManagerKey = '',
  managerOptions = [],
  loadingManagers = false,
  onAddressChange,
  onAddressBlur,
  onManagerChangeMeta
}) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.75fr) minmax(0, 1.25fr)', gap: '6px' }}>
      <CellComponent label="Address">
        <input
          type="text"
          value={address}
          maxLength={250}
          onChange={(e) => onAddressChange && onAddressChange(e.target.value)}
          onBlur={(e) => onAddressBlur && onAddressBlur(normalizeEmployeeAddress(e.target.value))}
          placeholder="House/Flat No., Street, Area, City, PIN"
          title={address || 'Residential address'}
          className={inputClassName}
        />
      </CellComponent>
      <CellComponent label="Reporting Manager">
        <ReportingManagerSelect
          managerKey={reportingManagerKey}
          managerName={reportingManager}
          managerOptions={managerOptions}
          isLoading={loadingManagers}
          onChangeMeta={onManagerChangeMeta}
          className={inputClassName}
        />
      </CellComponent>
    </div>
  );
}
