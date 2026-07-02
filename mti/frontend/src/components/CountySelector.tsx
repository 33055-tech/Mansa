/**
 * MTI – County Selector Component
 *
 * Dropdown listing all 47 Kenya counties.
 * Used in registration, directory filtering, and profile editing.
 */

import React from 'react';
import { KENYA_COUNTIES } from '../../../shared/src/types';

interface CountySelectorProps {
  value:      string;
  onChange:   (county: string) => void;
  placeholder?: string;
  className?:   string;
  required?:    boolean;
  disabled?:    boolean;
  includeAll?:  boolean;   // Show "All Counties" option (for filters)
}

export const CountySelector: React.FC<CountySelectorProps> = ({
  value,
  onChange,
  placeholder = 'Select county',
  className   = '',
  required    = false,
  disabled    = false,
  includeAll  = false,
}) => {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      required={required}
      disabled={disabled}
      aria-label="Kenya county"
      className={[
        'block w-full rounded-lg border border-slate-300 bg-white',
        'px-3 py-2 text-sm text-slate-900',
        'focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      ].join(' ')}
    >
      <option value="" disabled={required} hidden={required}>
        {placeholder}
      </option>
      {includeAll && (
        <option value="">All Counties</option>
      )}
      {KENYA_COUNTIES.map((county) => (
        <option key={county} value={county}>
          {county}
        </option>
      ))}
    </select>
  );
};
