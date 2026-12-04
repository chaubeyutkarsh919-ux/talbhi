import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useApiIsLoaded,
  useApiLoadingStatus,
  APILoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Navigation, Store, Home } from 'lucide-react';
import type { OrderRecord } from '../types/talbhi';

interface DeliveryMapTrackerProps {
  order: OrderRecord;
  hasMapsApiKey: boolean;
  onRoutePathReady?: (points: Array<{ lat: number; lng: number }>, distanceMeters: number, durationMillis: number) => void;
}

function useAdvancedMarkerRef() {
  const [marker, setMarker] = useState<google.maps.marker.AdvancedMarkerElement | null>(null);
  const refCallback = useCallback((m: google.maps.marker.AdvancedMarkerElement | null) => {
    setMarker(m);
  }, []);
  return [refCallback, marker] as const;
}

interface RouteOverlayProps {
  origin: { lat: number; lng: number };
  destination: { lat: number; lng: number };
  onRoutePathReady?: (points: Array<{ lat: number; lng: number }>, distanceMeters: number, durationMillis: number) => void;
}

const RouteOverlay: React.FC<RouteOverlayProps> = ({ origin, destination, onRoutePathReady }) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    if (!routesLib || !map) return;

    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    const request = {
      origin: { lat: origin.lat, lng: origin.lng },
      destination: { lat: destination.lat, lng: destination.lng },
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    };

    let cancelled = false;

    (routesLib.Route as unknown as {
      computeRoutes: (req: typeof request) => Promise<{
        routes: Array<{
          path?: google.maps.LatLng[];
          distanceMeters?: number;
          durationMillis?: number;
          viewport?: google.maps.LatLngBounds;
          createPolylines: () => google.maps.Polyline[];
        }>;
      }>;
    })
      .computeRoutes(request)
      .then(({ routes }) => {
        if (cancelled || !routes || routes.length === 0) return;
        const primaryRoute = routes[0];
        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((polyline) => {
          polyline.setOptions({
            strokeColor: '#B45309',
            strokeOpacity: 0.9,
            strokeWeight: 5,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport, 48);
        }

        if (primaryRoute.path && onRoutePathReady) {
          const pts = primaryRoute.path.map((pt) => ({
            lat: pt.lat(),
            lng: pt.lng(),
          }));
          onRoutePathReady(
            pts,
            primaryRoute.distanceMeters ?? 0,
            primaryRoute.durationMillis ?? 0
          );
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      });

    return () => {
      cancelled = true;
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [routesLib, map, origin.lat, origin.lng, destination.lat, destination.lng]);

  return null;
};

const FallbackRouteVisualizer: React.FC<{ order: OrderRecord }> = ({ order }) => {
  const pct = Math.max(0, Math.min(100, order.progressPct));
  const courierX = 14 + (72 * pct) / 100;
  const courierY = 68 - Math.sin((pct / 100) * Math.PI) * 26 - (26 * pct) / 100;

  return (
    <div className="relative w-full h-[340px] lg:h-[420px] rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-[#161514]">
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="w-full h-full text-stone-200 dark:text-stone-800"
        aria-label="Live delivery route schematic"
      >
        <defs>
          <pattern id="talbhi-grid" width="10" height="10" patternUnits="userSpaceOnUse">
            <path d="M 10 0 L 0 0 0 10" fill="none" stroke="currentColor" strokeWidth="0.4" />
          </pattern>
        </defs>
        <rect width="100" height="100" fill="url(#talbhi-grid)" />
        <path
          d="M 14 68 Q 48 20 86 42"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeDasharray="2 2"
        />
        <path
          d="M 14 68 Q 48 20 86 42"
          fill="none"
          stroke="#B45309"
          strokeWidth="2.2"
          strokeDasharray="120"
          strokeDashoffset={120 - (120 * pct) / 100}
        />
      </svg>

      {/* Hub marker */}
      <div
        className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
        style={{ left: '14%', top: '68%' }}
      >
        <div className="w-9 h-9 rounded-full bg-stone-900 text-white flex items-center justify-center shadow-md border-2 border-white dark:border-stone-900">
          <Store className="w-4 h-4" />
        </div>
        <span className="mt-1 px-2 py-0.5 bg-white/95 dark:bg-stone-900/95 border border-stone-200 dark:border-stone-700 rounded text-[11px] font-medium text-stone-800 dark:text-stone-200 shadow-xs whitespace-nowrap">
          Dispatch Hub
        </span>
      </div>

      {/* Destination marker */}
      <div
        className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
        style={{ left: '86%', top: '42%' }}
      >
        <div className="w-9 h-9 rounded-full bg-emerald-700 text-white flex items-center justify-center shadow-md border-2 border-white dark:border-stone-900">
          <Home className="w-4 h-4" />
        </div>
        <span className="mt-1 px-2 py-0.5 bg-white/95 dark:bg-stone-900/95 border border-stone-200 dark:border-stone-700 rounded text-[11px] font-medium text-stone-800 dark:text-stone-200 shadow-xs whitespace-nowrap">
          Your Address
        </span>
      </div>

      {/* Live courier marker */}
      <div
        className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center transition-all duration-500"
        style={{ left: `${courierX}%`, top: `${courierY}%` }}
      >
        <div className="w-10 h-10 rounded-full bg-amber-700 text-white flex items-center justify-center shadow-lg border-2 border-white dark:border-stone-900">
          <Navigation className="w-4 h-4" />
        </div>
        <span className="mt-1 px-2 py-0.5 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950 rounded text-[11px] font-medium shadow-sm whitespace-nowrap tabular-nums">
          {order.courierName} · {order.etaMinutes}m
        </span>
      </div>

      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between bg-white/95 dark:bg-stone-900/95 backdrop-blur-sm border border-stone-200 dark:border-stone-700 rounded-xl px-3.5 py-2 text-xs text-stone-600 dark:text-stone-400">
        <span className="font-mono tabular-nums">
          GPS {order.courierLat.toFixed(4)}, {order.courierLng.toFixed(4)}
        </span>
        <span className="font-medium text-stone-900 dark:text-stone-100 tabular-nums">{order.progressPct}% complete</span>
      </div>
    </div>
  );
};

const LiveGoogleMapContent: React.FC<DeliveryMapTrackerProps> = ({
  order,
  onRoutePathReady,
}) => {
  const isLoaded = useApiIsLoaded();
  const status = useApiLoadingStatus();
  const [courierRef, courierMarker] = useAdvancedMarkerRef();
  const [infoOpen, setInfoOpen] = useState(false);

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return <FallbackRouteVisualizer order={order} />;
  }

  if (!isLoaded) {
    return (
      <div className="w-full h-[340px] lg:h-[420px] rounded-2xl border border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-[#161514] flex items-center justify-center text-sm text-stone-600 dark:text-stone-400">
        Loading live courier map...
      </div>
    );
  }

  const centerLat = (order.originLat + order.destinationLat) / 2;
  const centerLng = (order.originLng + order.destinationLng) / 2;

  return (
    <div className="relative w-full h-[340px] lg:h-[420px] rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-[#161514]">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={{ lat: centerLat, lng: centerLng }}
        defaultZoom={13}
        gestureHandling="greedy"
        disableDefaultUI={false}
        streetViewControl={false}
        mapTypeControl={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
      >
        <RouteOverlay
          origin={{ lat: order.originLat, lng: order.originLng }}
          destination={{ lat: order.destinationLat, lng: order.destinationLng }}
          onRoutePathReady={onRoutePathReady}
        />

        {/* Origin Hub Marker */}
        <AdvancedMarker
          position={{ lat: order.originLat, lng: order.originLng }}
          title="TALBHI Dispatch Hub"
        >
          <Pin background="#141413" borderColor="#141413" glyphColor="#F8F7F4" scale={0.95} />
        </AdvancedMarker>

        {/* Destination Customer Marker */}
        <AdvancedMarker
          position={{ lat: order.destinationLat, lng: order.destinationLng }}
          title="Delivery Destination"
        >
          <Pin background="#15803D" borderColor="#14532D" glyphColor="#FFFFFF" scale={1.0} />
        </AdvancedMarker>

        {/* Live Courier Marker */}
        <AdvancedMarker
          ref={courierRef}
          position={{ lat: order.courierLat, lng: order.courierLng }}
          title={`${order.courierName} (${order.courierVehicle})`}
          onClick={() => setInfoOpen(true)}
        >
          <div className="w-10 h-10 rounded-full bg-amber-700 text-white border-2 border-white shadow-lg flex items-center justify-center cursor-pointer">
            <Navigation className="w-4 h-4" />
          </div>
        </AdvancedMarker>

        {infoOpen && courierMarker && (
          <InfoWindow anchor={courierMarker} onCloseClick={() => setInfoOpen(false)}>
            <div className="p-1 text-xs text-stone-800 space-y-0.5">
              <p className="font-semibold text-stone-900">{order.courierName}</p>
              <p className="text-stone-600">{order.courierVehicle}</p>
              <p className="font-mono text-amber-800 tabular-nums">ETA: {order.etaMinutes} min</p>
            </div>
          </InfoWindow>
        )}
      </GoogleMap>
    </div>
  );
};

export const DeliveryMapTracker: React.FC<DeliveryMapTrackerProps> = (props) => {
  if (!props.hasMapsApiKey) {
    return <FallbackRouteVisualizer order={props.order} />;
  }
  return <LiveGoogleMapContent {...props} />;
};
