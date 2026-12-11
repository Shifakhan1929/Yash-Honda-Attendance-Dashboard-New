import React, { useMemo } from 'react';
import {
  buildReportingManagerMeta,
  resolveSelectedManagerOption
} from '../../utils/managerOptions';

export default function ReportingManagerSelect({
  managerKey = '',
  managerName = '',
  managerOptions = [],
  isLoading = false,
  onChangeMeta,
  className = ''
}) {
  const { selectedValue, legacyName } = useMemo(
    () =>
      resolveSelectedManagerOption({
        reportingManager: managerName,
        reportingManagerKey: managerKey,
        managerOptions
      }),
    [managerName, managerKey, managerOptions]
  );

  const hasManagers = managerOptions.length > 0;
  const isDisabled = !hasManagers && !legacyName;

  const handleChange = (e) => {
    const nextMeta = buildReportingManagerMeta({
      selectedValue: e.target.value,
      managerOptions,
      fallbackLegacyName: legacyName
    });
    if (onChangeMeta) onChangeMeta(nextMeta);
  };

  if (isDisabled) {
    return (
      <select
        value=""
        disabled
        title="Add a Manager in User Groups first to make them selectable here"
        className={`${className} text-slate-400 cursor-not-allowed`}
      >
        <option value="">
          {isLoading ? 'Loading User Group managers...' : 'Add Manager in User Groups first'}
        </option>
      </select>
    );
  }

  return (
    <select
      value={selectedValue}
      onChange={handleChange}
      title={
        legacyName
          ? `"${legacyName}" is not currently in the User Groups Manager group`
          : 'Select a Manager defined in User Groups'
      }
      className={`${className} cursor-pointer`}
    >
      <option value="">Select Manager</option>
      {managerOptions.map((m) => (
        <option key={m.value} value={m.value}>
          {m.name}
          {m.location && m.location !== 'All Branches' ? ` (${m.location})` : ''}
        </option>
      ))}
      {legacyName && (
        <option value={`__legacy__:${legacyName}`}>
          {legacyName} (Not in Manager Group)
        </option>
      )}
    </select>
  );
}
