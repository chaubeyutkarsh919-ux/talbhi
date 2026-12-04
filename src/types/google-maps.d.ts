declare namespace google {
  namespace maps {
    class LatLng {
      lat(): number;
      lng(): number;
    }

    class LatLngBounds {
      constructor();
    }

    class Polyline {
      setOptions(options: Record<string, unknown>): void;
      setMap(map: unknown): void;
    }

    namespace marker {
      class AdvancedMarkerElement {}
    }

    namespace places {
      class AutocompleteSessionToken {}

      interface Place {
        formattedAddress?: string;
        location?: LatLng;
        fetchFields(options: { fields: string[] }): Promise<void>;
      }

      interface PlacePrediction {
        text: { text: string };
        toPlace(): Place;
      }

      interface AutocompleteSuggestion {
        placePrediction?: PlacePrediction;
      }

      interface AutocompleteRequest {
        input: string;
        sessionToken?: AutocompleteSessionToken;
        [key: string]: unknown;
      }

      const AutocompleteSuggestion: {
        fetchAutocompleteSuggestions(request: AutocompleteRequest): Promise<{
          suggestions: AutocompleteSuggestion[];
        }>;
      };
    }
  }
}
