export interface ClientUser {
  id: number;
  username: string;
  name: string;
  role: 'ADMIN' | 'DRIVER';
  isActive: boolean;
  licenceExpiry: string | null;
  createdAt: string;
}

export interface FleetSettings {
  id: number;
  incompleteTripHours: number;
  confirmDistanceKm: number;
  timezone: string;
  updatedAt: string;
}

export type TripStatus = 'ACTIVE' | 'AWAITING_READING' | 'COMPLETED' | 'CANCELLED';
export type DriverAckStatus = 'CONFIRMED' | 'DONT_REMEMBER' | 'DISPUTED';
export type CorrectionStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface OpenTripSummary {
  id: number;
  driverId: number;
  driverName: string;
  startKm: number;
  startTime: string;
  purpose: string;
  status: TripStatus;
}

export interface VehicleItem {
  id: number;
  qrCode: string;
  registrationNumber: string;
  name: string;
  brand: string;
  model: string;
  vehicleType: string;
  fuelType: string;
  currentKm: number;
  reserveCapacityLitres: number | null;
  insuranceExpiry: string | null;
  pucExpiry: string | null;
  roadTaxExpiry: string | null;
  permitExpiry: string | null;
  fitnessExpiry: string | null;
  nextServiceKm: number | null;
  nextServiceDate: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  availabilityStatus?: 'Available' | 'In use';
  openTrip?: OpenTripSummary | null;
}

export interface DriverVehicleItem extends VehicleItem {
  availabilityStatus: 'Available' | 'In use';
  openTrip: OpenTripSummary | null;
}

export interface TripItem {
  id: number;
  vehicleId: number;
  driverId: number;
  startKm: number;
  endKm: number | null;
  distance: number | null;
  gapBeforeKm: number;
  unassignedAfterKm: number;
  startTime: string;
  endTime: string | null;
  confirmedAt: string | null;
  purpose: string;
  status: TripStatus;
  closedByUserId: number | null;
  closedByName: string | null;
  closureType: string | null;
  closureReason: string | null;
  isEstimated: boolean;
  needsReview: boolean;
  nextTripId: number | null;
  driverAckStatus: DriverAckStatus | null;
  driverAckAt: string | null;
  hasPhoto: boolean;
  isOverdueIncomplete: boolean;
  createdAt: string;
  updatedAt: string;
  vehicleRegistration: string;
  vehicleName: string;
  vehicleCurrentKm: number;
  driverName: string;
  driverUsername: string;
}

export interface CorrectionRequestItem {
  id: number;
  tripId: number;
  requestedByUserId: number;
  requestedStartKm: number | null;
  requestedEndKm: number | null;
  reason: string;
  photoPath: string | null;
  status: CorrectionStatus;
  reviewedByUserId: number | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
  updatedAt: string;
  vehicleId: number;
  vehicleRegistration: string;
  vehicleName: string;
  tripStartKm: number;
  tripEndKm: number | null;
  tripNextStartKm: number | null;
  requestedByName: string;
  requestedByUsername: string;
  reviewedByName: string | null;
}

export interface AdminCorrectionPreviewTrip {
  tripId: number;
  relation: 'previous' | 'target' | 'next';
  driverName: string;
  status: TripStatus;
  purpose: string;
  oldStartKm: number;
  newStartKm: number;
  oldEndKm: number | null;
  newEndKm: number | null;
  oldDistance: number | null;
  newDistance: number | null;
  oldUnassignedAfterKm: number;
  newUnassignedAfterKm: number;
  changed: boolean;
}

export interface AdminCorrectionPreview {
  valid: boolean;
  errors: string[];
  warnings: string[];
  vehicleRegistration: string;
  vehicleName: string;
  vehicleOldCurrentKm: number;
  vehicleNewCurrentKm: number;
  affectedTrips: AdminCorrectionPreviewTrip[];
}

export interface AuditLogItem {
  id: number;
  actorUserId: number | null;
  actorUsername: string;
  action: string;
  entityType: string;
  entityId: string;
  entityLabel: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  reason: string | null;
  createdAt: string;
}

export interface AdminOverviewData {
  user: ClientUser;
  settings: FleetSettings;
  stats: {
    totalUsers: number;
    activeUsers: number;
    adminCount: number;
    driverCount: number;
    totalVehicles: number;
    activeVehicles: number;
    incompleteTripsCount: number;
    pendingCorrectionsCount: number;
  };
  incompleteTrips: TripItem[];
  pendingCorrections: CorrectionRequestItem[];
}

export interface DriverHomeData {
  user: ClientUser;
  settings: FleetSettings;
  activeTrip: TripItem | null;
  awaitingReadingTrips: TripItem[];
  estimatedTripsNeedingAck: TripItem[];
  myTrips: TripItem[];
  myCorrectionRequests: CorrectionRequestItem[];
  vehicles: DriverVehicleItem[];
}

export interface VehicleTripContextData {
  vehicle: DriverVehicleItem;
  settings: FleetSettings;
  activeTrip: TripItem | null;
  awaitingReadingTrips: TripItem[];
}

export interface SignedPhotoUploadResponse {
  uploadUrl: string;
  photoPath: string;
  method: 'PUT';
  storageProvider: 'supabase' | 'private-local';
  expiresInSeconds: number;
}

export interface PaginationInfo {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface TripHistoryResponse {
  trips: TripItem[];
  pagination: PaginationInfo;
}

export type ReportPeriod = 'daily' | 'weekly' | 'monthly' | 'custom';

export interface VehicleReportRow {
  vehicleId: number;
  vehicleRegistration: string;
  vehicleName: string;
  tripCount: number;
  completedTrips: number;
  confirmedTrips: number;
  estimatedTrips: number;
  openTrips: number;
  confirmedKm: number;
  estimatedKm: number;
  totalKm: number;
  unassignedKm: number;
}

export interface DriverReportRow {
  driverId: number;
  driverName: string;
  driverUsername: string;
  tripCount: number;
  completedTrips: number;
  confirmedTrips: number;
  estimatedTrips: number;
  openTrips: number;
  confirmedKm: number;
  estimatedKm: number;
  totalKm: number;
}

export interface DateReportRow {
  date: string;
  label: string;
  tripCount: number;
  completedTrips: number;
  confirmedTrips: number;
  estimatedTrips: number;
  openTrips: number;
  confirmedKm: number;
  estimatedKm: number;
  totalKm: number;
  unassignedKm: number;
}

export interface UnassignedGapEvent {
  tripId: number;
  vehicleId: number;
  vehicleRegistration: string;
  vehicleName: string;
  date: string;
  startTime: string;
  fromKm: number;
  toKm: number;
  gapKm: number;
}

export interface TripReportData {
  range: {
    period: ReportPeriod;
    startDate: string;
    endDate: string;
    label: string;
  };
  timezone: 'Asia/Kolkata';
  isDriverScoped: boolean;
  summary: {
    tripCount: number;
    completedTrips: number;
    confirmedTrips: number;
    estimatedTrips: number;
    openTrips: number;
    cancelledTripsExcluded: number;
    confirmedKm: number;
    estimatedKm: number;
    totalKm: number;
    unassignedKm: number;
  };
  byVehicle: VehicleReportRow[];
  byDriver: DriverReportRow[];
  byDate: DateReportRow[];
  unassignedEvents: UnassignedGapEvent[];
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    code?: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const OFFLINE_ERROR_MESSAGE =
  'You are offline. Nothing was submitted — your entries stay on screen so you can save once back online.';

function assertOnlineForNetworkAction(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError(0, OFFLINE_ERROR_MESSAGE, 'OFFLINE');
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    token?: string | null;
  } = {}
): Promise<T> {
  assertOnlineForNetworkAction();

  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, OFFLINE_ERROR_MESSAGE, 'OFFLINE');
  }

  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    details?: Record<string, unknown>;
  };

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data.error ?? `Request failed (${response.status}).`,
      data.code,
      data.details
    );
  }

  return data as T;
}

export async function uploadCompressedOdometerPhoto(
  token: string,
  blob: Blob,
  contentType: 'image/jpeg' | 'image/png' | 'image/webp'
): Promise<string> {
  assertOnlineForNetworkAction();

  const signed = await apiRequest<SignedPhotoUploadResponse>('/api/photos/upload-url', {
    method: 'POST',
    token,
    body: { contentType },
  });

  let putRes: Response;
  try {
    putRes = await fetch(signed.uploadUrl, {
      method: signed.method,
      headers: {
        'Content-Type': contentType,
      },
      body: blob,
    });
  } catch {
    throw new ApiError(0, OFFLINE_ERROR_MESSAGE, 'OFFLINE');
  }

  if (!putRes.ok) {
    const errBody = (await putRes.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(
      putRes.status,
      errBody.error ?? 'Failed to upload compressed odometer photo.'
    );
  }

  return signed.photoPath;
}

export async function fetchAuthorizedPhotoObjectUrl(
  token: string,
  apiPath: string
): Promise<string> {
  const res = await fetch(apiPath, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new ApiError(res.status, 'Unable to load odometer photo.');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function downloadAuthorizedCsv(
  token: string,
  apiPath: string,
  fallbackFilename: string
): Promise<void> {
  assertOnlineForNetworkAction();

  let res: Response;
  try {
    res = await fetch(apiPath, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new ApiError(0, OFFLINE_ERROR_MESSAGE, 'OFFLINE');
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, errBody.error ?? 'Unable to download CSV export.');
  }

  const disposition = res.headers.get('content-disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match?.[1] ?? fallbackFilename;

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
