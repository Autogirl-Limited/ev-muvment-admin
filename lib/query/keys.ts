/**
 * Query key factory: one place that defines every cache key, so invalidation
 * and prefetching can't drift apart. Keys go from general to specific, so
 * invalidating a prefix (`["users"]`) covers everything beneath it.
 *
 * Adding a resource, e.g. vehicles:
 *   vehicles: {
 *     all: ["vehicles"] as const,
 *     list: (filters: VehicleFilters) => ["vehicles", "list", filters] as const,
 *     detail: (id: string) => ["vehicles", "detail", id] as const,
 *   },
 */
export const queryKeys = {
  /** The signed-in staff member (`GET /users/me`). */
  me: ["me"] as const,
  /** The signed-in user's 2FA options (`GET /auth/2fa/methods`). Under `me`, so refreshing the user refreshes it too. */
  myTwoFactorMethods: ["me", "two-factor-methods"] as const,
  /** Devices the signed-in user can sign in to this site with by fingerprint / face (`GET /auth/passkeys`). */
  myPasskeys: ["me", "passkeys"] as const,
  /** Which gateways drivers get a bank account with (`GET /payments/dva-providers`). */
  dvaProviders: ["payments", "dva-providers"] as const,
  /** Whether a driver's BVN / NIN is on file (`GET /users/{id}/kyc`). Under `users`, so refreshing people refreshes it. */
  driverKyc: (userId: string) => ["users", "kyc", userId] as const,
  /** Devices a user can sign in from by fingerprint / face (`GET /users/{id}/passkeys`). Under `users`, like KYC. */
  userPasskeys: (userId: string) => ["users", "passkeys", userId] as const,
  /** Admin: which 2FA methods the platform offers (`GET /auth-settings/two-factor-methods`). */
  authMethodSettings: ["auth-settings", "two-factor-methods"] as const,
  dashboard: {
    all: ["dashboard"] as const,
    overview: ["dashboard", "overview"] as const,
    financialSummary: (filters: unknown) => ["dashboard", "financial-summary", filters] as const,
    needsAttention: ["dashboard", "needs-attention"] as const,
    allocationsByStatus: (filters: unknown) => ["dashboard", "allocations-by-status", filters] as const,
    vehicleCondition: ["dashboard", "vehicle-condition"] as const,
    moneyTrend: (filters: unknown) => ["dashboard", "money-trend", filters] as const,
  },
  driverApplications: {
    all: ["driver-applications"] as const,
    list: (filters: unknown) => ["driver-applications", "list", filters] as const,
    detail: (id: string) => ["driver-applications", "detail", id] as const,
    counts: (searchTerm: string) => ["driver-applications", "counts", searchTerm] as const,
  },
  dvaTransactions: {
    all: ["dva-transactions"] as const,
    list: (filters: unknown) => ["dva-transactions", "list", filters] as const,
    detail: (id: string) => ["dva-transactions", "detail", id] as const,
    stats: (filters: unknown) => ["dva-transactions", "stats", filters] as const,
  },
  /** The daily DVA payments email: schedule, recipients, send history. */
  dailyReport: ["daily-report"] as const,
  dailyReportRuns: (page: number) => ["daily-report", "runs", page] as const,
  boltRides: {
    all: ["bolt-rides"] as const,
    list: (filters: unknown) => ["bolt-rides", "list", filters] as const,
    summary: (filters: unknown) => ["bolt-rides", "summary", filters] as const,
    drivers: (filters: unknown) => ["bolt-rides", "drivers", filters] as const,
    driver: (key: string, range: unknown) => ["bolt-rides", "driver", key, range] as const,
    online: (company: number | undefined) => ["bolt-rides", "online", company ?? "all"] as const,
  },
  boltVariance: {
    all: ["bolt-variance"] as const,
    report: (filters: unknown) => ["bolt-variance", "report", filters] as const,
    rides: (filters: unknown) => ["bolt-variance", "rides", filters] as const,
    drivers: ["bolt-variance", "drivers"] as const,
    candidates: (search: string) => ["bolt-variance", "candidates", search] as const,
    syncRuns: ["bolt-variance", "sync-runs"] as const,
    /** The 5 AM email: schedule, recipients, send history. */
    emailSettings: ["bolt-variance", "email-settings"] as const,
    emailRuns: (page: number) => ["bolt-variance", "email-settings", "runs", page] as const,
    /** Bolt fleet companies the API key can reach. */
    companies: ["bolt-variance", "companies"] as const,
  },
  leaderboard: {
    all: ["leaderboard"] as const,
    board: (filters: unknown) => ["leaderboard", "board", filters] as const,
  },
  chargeSessions: {
    all: ["charge-sessions"] as const,
    list: (filters: unknown) => ["charge-sessions", "list", filters] as const,
    detail: (id: string) => ["charge-sessions", "detail", id] as const,
    stats: (filters: unknown) => ["charge-sessions", "stats", filters] as const,
  },
  walletAllocations: {
    all: ["wallet-allocations"] as const,
    list: (filters: unknown) => ["wallet-allocations", "list", filters] as const,
    detail: (id: string) => ["wallet-allocations", "detail", id] as const,
    stats: (filters: unknown) => ["wallet-allocations", "stats", filters] as const,
    queue: ["wallet-allocations", "queue"] as const,
  },
  lotgrids: {
    all: ["lotgrids"] as const,
    fleetBalance: ["lotgrids", "fleet-balance"] as const,
  },
  notifications: {
    all: ["notifications"] as const,
    list: (filters: unknown) => ["notifications", "list", filters] as const,
    detail: (id: string) => ["notifications", "detail", id] as const,
    unreadCount: ["notifications", "unread-count"] as const,
  },
  dailyChecklists: {
    all: ["daily-checklists"] as const,
    list: (filters: unknown) => ["daily-checklists", "list", filters] as const,
    detail: (id: string) => ["daily-checklists", "detail", id] as const,
  },
  vehicles: {
    all: ["vehicles"] as const,
    list: (filters: unknown) => ["vehicles", "list", filters] as const,
    detail: (id: string) => ["vehicles", "detail", id] as const,
    /** Total for a filter, used for "used by N vehicles" hints. */
    count: (filters: unknown) => ["vehicles", "count", filters] as const,
  },
  vehicleTracking: {
    all: ["vehicle-tracking"] as const,
    fleet: (includeUnlinked: boolean) => ["vehicle-tracking", "fleet", includeUnlinked] as const,
    detail: (id: string) => ["vehicle-tracking", "detail", id] as const,
    history: (id: string, filters: unknown) => ["vehicle-tracking", "history", id, filters] as const,
    devices: ["vehicle-tracking", "devices"] as const,
    commands: (id: string) => ["vehicle-tracking", "commands", id] as const,
  },
  vehicleMaintenance: {
    all: ["vehicle-maintenance"] as const,
    list: (vehicleId: string, page: number) => ["vehicle-maintenance", "list", vehicleId, page] as const,
  },
  vehicleTypes: {
    all: ["vehicle-types"] as const,
    list: (filters: unknown) => ["vehicle-types", "list", filters] as const,
  },
  vehicleMakes: {
    all: ["vehicle-makes"] as const,
    list: (filters: unknown) => ["vehicle-makes", "list", filters] as const,
  },
  vehicleModels: {
    all: ["vehicle-models"] as const,
    list: (filters: unknown) => ["vehicle-models", "list", filters] as const,
  },
  energyRate: {
    all: ["energy-rate"] as const,
    current: ["energy-rate", "current"] as const,
    history: (page: number) => ["energy-rate", "history", page] as const,
  },
  countries: {
    all: ["countries"] as const,
    list: (filters: unknown) => ["countries", "list", filters] as const,
  },
  states: {
    all: ["states"] as const,
    list: (filters: unknown) => ["states", "list", filters] as const,
    detail: (id: string) => ["states", "detail", id] as const,
  },
  /** The single global checklist configuration (`GET /checklist-settings`). */
  checklistSettings: ["checklist-settings"] as const,
  /** Per-state checklist settings (`GET /checklist-settings?stateId=`). `null` id = the global row. */
  stateChecklistSettings: (stateId: string | null) => ["checklist-settings", "state", stateId] as const,
  scheduleOverrides: {
    all: ["schedule-overrides"] as const,
    list: (vehicleId: string, filters: unknown) => ["schedule-overrides", "list", vehicleId, filters] as const,
  },
  pickupRequests: {
    all: ["pickup-requests"] as const,
    list: (filters: unknown) => ["pickup-requests", "list", filters] as const,
    detail: (id: string) => ["pickup-requests", "detail", id] as const,
  },
  dropOffMonitor: ["drop-off-monitor"] as const,
  paymentHolds: {
    all: ["payment-holds"] as const,
    active: (search: string) => ["payment-holds", "active", search] as const,
    history: (filters: unknown) => ["payment-holds", "history", filters] as const,
  },
  groups: {
    all: ["groups"] as const,
    list: (filters: unknown) => ["groups", "list", filters] as const,
    detail: (id: string) => ["groups", "detail", id] as const,
  },
  users: {
    all: ["users"] as const,
    drivers: (searchTerm: string) => ["users", "drivers", searchTerm] as const,
    assignableDrivers: (searchTerm: string) => ["users", "assignable-drivers", searchTerm] as const,
    detail: (id: string) => ["users", "detail", id] as const,
    /** Every user of one role, loaded in full (the people screens filter locally). */
    roster: (userType: string) => ["users", "roster", userType] as const,
    usernameCheck: (username: string) => ["users", "username-check", username] as const,
    usernameSuggestions: (first: string, last: string) => ["users", "username-suggestions", first, last] as const,
    search: (searchTerm: string) => ["users", "search", searchTerm] as const,
    recycleBin: (filters: object) => ["users", "recycle-bin", filters] as const,
    recycleBinItem: (id: string) => ["users", "recycle-bin-item", id] as const,
  },
};
