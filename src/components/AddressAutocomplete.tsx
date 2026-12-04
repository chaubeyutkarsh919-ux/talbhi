import React, { useCallback, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { MapPin } from 'lucide-react';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';

interface AddressAutocompleteProps {
  value: string;
  onChange: (address: string) => void;
  onSelectLocation?: (result: { address: string; lat: number; lng: number }) => void;
  placeholder?: string;
  id?: string;
}

export const AddressAutocomplete: React.FC<AddressAutocompleteProps> = ({
  value,
  onChange,
  onSelectLocation,
  placeholder = 'Street address, suite, city',
  id = 'delivery-address-input',
}) => {
  const places = useMapsLibrary('places');
  const [focused, setFocused] = useState(false);
  const { suggestions, isLoading, resetSession } = useAutocompleteSuggestions(
    focused ? value : ''
  );

  const handleSelect = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!places || !suggestion.placePrediction) return;
      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['formattedAddress', 'location'],
        });
        const formatted = place.formattedAddress || suggestion.placePrediction.text.text;
        onChange(formatted);
        if (place.location && onSelectLocation) {
          onSelectLocation({
            address: formatted,
            lat: place.location.lat(),
            lng: place.location.lng(),
          });
        }
        resetSession();
        setFocused(false);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      }
    },
    [places, onChange, onSelectLocation, resetSession]
  );

  return (
    <div className="relative">
      <div className="relative flex items-center">
        <MapPin className="w-4 h-4 text-stone-400 absolute left-3.5 pointer-events-none" />
        <input
          id={id}
          type="text"
          value={value}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setTimeout(() => setFocused(false), 180);
          }}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete="street-address"
          className="w-full min-h-[44px] pl-10 pr-4 py-2.5 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700 transition-colors"
        />
      </div>

      {focused && suggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute z-30 mt-1.5 w-full bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-700 rounded-xl shadow-lg overflow-hidden divide-y divide-stone-100 dark:divide-stone-800 max-h-60 overflow-y-auto"
        >
          {suggestions.map((suggestion, index) => (
            <li key={index}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  void handleSelect(suggestion);
                }}
                className="w-full text-left px-4 py-3 text-sm text-stone-800 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors flex items-start gap-2.5 min-h-[44px]"
              >
                <MapPin className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <span className="line-clamp-2">{suggestion.placePrediction?.text.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {focused && isLoading && value.trim().length >= 3 && (
        <p className="text-xs text-stone-500 dark:text-stone-400 mt-1 px-1">Searching verified addresses...</p>
      )}
    </div>
  );
};
