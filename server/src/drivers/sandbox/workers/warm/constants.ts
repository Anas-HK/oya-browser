/** Deployment-owned pool identity and safety limits. */
export const POOL = 'oya-warm';
/** API calls and standby capacity are bounded even if a setting is mistyped. */
export const MAX_SIZE = 20;
/** Replace aging pods well before their absolute Kubernetes deadline. */
export const IDLE_SECONDS = 900;
/** Time allowed for a pod to schedule and start before recycling. */
export const BOOT_SECONDS = 180;
/** Time conversion for timestamps returned by Kubernetes. */
export const SECOND_MS = 1000;
/** Don't fork an unbounded number of kubectl processes while filling a pool. */
export const BATCH = 4;
/** Detect the Unix socket without opening it and consuming its one assignment. */
export const PROBE_SECONDS = 1;
/** The sender executes only in the selected pod. No customer strings enter this program. */
export const DELIVERY = `
const uid=process.argv[1];
if (!uid || uid!==process.env.OYA_WARM_UID) process.exit(1);
const socket=require('node:net').connect('/tmp/oya-warm/claim.sock');
socket.once('connect',()=>process.stdin.pipe(socket));
socket.pipe(process.stdout);
socket.setTimeout(5000,()=>process.exit(1));
socket.on('error',()=>process.exit(1));
`;

/** Bound each read of claimed session rows even when many browsers are active. */
export const SESSION_BATCH = 100;

/** Preserve a pending slot across two 30s CLI operations and a small scheduling margin. */
export const RESERVE_MS = 75000;
