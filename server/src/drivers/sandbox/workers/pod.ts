/** Shared cold and prestarted pod restrictions, resources and lifetime. */
import { callbackEnv } from './callback.ts';
import { SECONDS_PER_MINUTE } from '../../constants.ts';

/** No privilege escalation, no capabilities, the runtime's default seccomp profile. */
const RESTRICTED = {
  allowPrivilegeEscalation: false,
  capabilities: { drop: ['ALL'] },
  seccompProfile: { type: 'RuntimeDefault' },
};

/** Never restarted, no API token, a memory-backed /dev/shm, and a hard deadline. */
export const podSpec = (config, spec) => ({
  restartPolicy: 'Never',
  automountServiceAccountToken: false,
  enableServiceLinks: false,
  activeDeadlineSeconds: spec.lifetimeMinutes * SECONDS_PER_MINUTE,
  volumes: [{ name: 'dev-shm', emptyDir: { medium: 'Memory', sizeLimit: '512Mi' } }],
  containers: [browserContainer(config, spec)],
});

/** The browser container, its environment from the Secret. */
const browserContainer = (config, spec) => ({
  name: 'browser',
  image: config.image,
  ...callbackEnv(config),
  envFrom: [{ secretRef: { name: spec.name } }],
  volumeMounts: [{ name: 'dev-shm', mountPath: '/dev/shm' }],
  resources: { requests: { memory: '512Mi', cpu: '250m' }, limits: { memory: '2Gi' } },
  securityContext: RESTRICTED,
});
