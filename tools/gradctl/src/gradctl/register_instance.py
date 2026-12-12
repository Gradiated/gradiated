"""Render one GPU registration Job from the reviewed fleet Deployment. No cluster access."""

import argparse
from pathlib import Path
import re

from .core import CliError, Context, DependencyMissing, Meta, Result, UsageError, leaf

KUBE = Path('environments/prod/us-east-1/kubernetes')
SOURCE = KUBE / 'gpu-inference/gpu-fleet.yaml'
APPLICATION = KUBE / 'platform/gpu-registration.yaml'
OUTPUT = KUBE / 'operations/gpu-registration/register-instance.yaml'
IDS = {'aws': r'i-[0-9a-f]{8,17}', 'runpod': r'[a-z0-9]{1,40}'}
FLEET_ENV = (
    'DATABASE_URL_FILE', 'FLEET_ACCOUNTS', 'PINS_FILE', 'GPU_CONTROL_ENDPOINT',
    'TAILSCALE_SOCKS5_PORT', 'TAILSCALE_LOCALAPI_SOCKET',
)
AWS_ENV = (
    'AWS_GPU_OPERATOR_ROLE_ARNS',
    'AWS_GPU_REGION', 'AWS_GPU_BOOTSTRAP_INSTANCE_PROFILE', 'AWS_GPU_LAUNCH_TEMPLATE', 'AWS_GPU_SECRET_KMS_KEY',
)


class Once(argparse.Action):
    """Match the registration program's rejection of duplicate arguments."""

    def __call__(self, parser, namespace, values, option_string=None):
        if getattr(namespace, self.dest) is not None:
            raise UsageError(f'{option_string} can only be supplied once')
        setattr(namespace, self.dest, True if self.nargs == 0 else values)


def named(items, name):
    matches = [item for item in items if item['name'] == name]
    if len(matches) != 1:
        raise CliError(f'expected exactly one {name} in {SOURCE}')
    return matches[0]


def pinned(container):
    image = container['image']
    if not re.fullmatch(r'\S+@sha256:[0-9a-f]{64}', image):
        raise CliError(f"{container['name']} must have a digest-pinned image in {SOURCE}")
    return image


def security():
    return {'allowPrivilegeEscalation': False, 'readOnlyRootFilesystem': True, 'capabilities': {'drop': ['ALL']}}


def job(fleet, arguments, provider, aws_account_id):
    operator = named(fleet['containers'], 'gpu-fleet')
    sidecar = named(fleet['initContainers'], 'tailscale')
    settings = operator['env']
    env = {key: named(settings, key)['value'] for key in FLEET_ENV}
    # AWS_REGION is also used for fleet secrets on RunPod. Pod Identity
    # supplies the region when the Deployment has no explicit override.
    for key in ('AWS_REGION', *(AWS_ENV if provider == 'aws' else ())):
        if any(e['name'] == key for e in settings):
            setting = named(settings, key)
            if 'valueFrom' in setting or 'value' not in setting:
                raise CliError(f'expected literal {key} in {SOURCE}')
            value = setting['value']
            if value != '':
                env[key] = value
    if not all(isinstance(value, str) and value for value in env.values()):
        raise CliError(f'expected literal fleet settings in {SOURCE}')
    if provider == 'aws':
        roles = [role.strip() for role in env.get('AWS_GPU_OPERATOR_ROLE_ARNS', '').split(',') if role.strip()]
        accounts = [pair.strip() for pair in env['FLEET_ACCOUNTS'].split(',')]
        if len(roles) > 1 and not aws_account_id:
            raise UsageError('multiple GPU roles configured, specify --aws-account-id')
        selected = []
        for role in roles:
            match = re.fullmatch(r'arn:aws:iam::([0-9]{12}):role/[\w+=,.@/-]{1,512}', role)
            if not match or f'aws/{match[1]}' not in accounts:
                raise CliError('GPU role must belong to a configured fleet account')
            if not aws_account_id or aws_account_id == match[1]:
                selected.append(role)
        if len(selected) != 1:
            raise CliError('expected one GPU operator role for the selected AWS account')
        env['AWS_GPU_OPERATOR_ROLE_ARNS'] = selected[0]
    if (env['DATABASE_URL_FILE'] != '/var/run/gpu-fleet/database-url' or
            env['PINS_FILE'] != '/etc/gpu-fleet/pins.json' or
            env['TAILSCALE_LOCALAPI_SOCKET'] != '/var/run/tailscale/tailscaled.sock'):
        raise CliError(f'check the registration mounts against {SOURCE}')

    # A native sidecar starts before the command and exits when it finishes.
    # No Kubernetes state or shared hostname survives a new registration.
    tailscale = {
        'name': 'tailscale', 'image': pinned(sidecar), 'restartPolicy': 'Always',
        'env': [
            {'name': 'POD_NAME', 'valueFrom': {'fieldRef': {'fieldPath': 'metadata.name'}}},
            {'name': 'TS_HOSTNAME', 'value': '$(POD_NAME)'},
            {'name': 'TS_AUTHKEY', 'value': 'file:/var/run/tailscale-auth/auth-key'},
            {'name': 'TS_EXTRA_ARGS', 'value': '--advertise-tags=tag:gpu-fleet'},
            {'name': 'TS_USERSPACE', 'value': 'true'},
            {'name': 'TS_SOCKS5_SERVER', 'value': '127.0.0.1:' + env['TAILSCALE_SOCKS5_PORT']},
            {'name': 'TS_SOCKET', 'value': env['TAILSCALE_LOCALAPI_SOCKET']},
            {'name': 'TS_KUBE_SECRET', 'value': ''},
            {'name': 'TS_ACCEPT_DNS', 'value': 'false'},
            {'name': 'TS_AUTH_ONCE', 'value': 'false'},
        ],
        'startupProbe': {
            'exec': {'command': ['sh', '-ec', 'tailscale --socket="$TS_SOCKET" ip -4 >/dev/null 2>&1']},
            'periodSeconds': 3, 'timeoutSeconds': 2, 'failureThreshold': 40,
        },
        'volumeMounts': [
            {'name': 'tailscale-auth', 'mountPath': '/var/run/tailscale-auth', 'readOnly': True},
            {'name': 'tailscale-socket', 'mountPath': '/var/run/tailscale'},
            {'name': 'tailscale-state', 'mountPath': '/var/lib/tailscale'},
            {'name': 'tailscale-tmp', 'mountPath': '/tmp'},
        ],
        'securityContext': security(),
        'resources': sidecar['resources'],
    }
    command = {
        'name': 'register-instance', 'image': pinned(operator),
        'command': ['node', 'services/gpu-fleet/dist/register-instance.js'], 'args': arguments,
        'env': [{'name': key, 'value': value} for key, value in env.items()],
        'volumeMounts': [
            {'name': 'credentials', 'mountPath': '/var/run/gpu-fleet', 'readOnly': True},
            {'name': 'pins', 'mountPath': '/etc/gpu-fleet', 'readOnly': True},
            {'name': 'tailscale-socket', 'mountPath': '/var/run/tailscale', 'readOnly': True},
        ],
        'securityContext': security(),
        'resources': {'requests': {'cpu': '20m', 'memory': '128Mi'}, 'limits': {'cpu': '500m', 'memory': '256Mi'}},
    }
    pod = {
        'serviceAccountName': 'gpu-fleet', 'automountServiceAccountToken': False,
        # SIGTERM blocks new SSH. Allow the remaining join or install (30m),
        # promotion checks (2 x 3m), profile lookup and detach (2 x 1m),
        # plus provider calls, secret cleanup, key revocation and sidecar exit.
        'enableServiceLinks': False, 'restartPolicy': 'Never', 'terminationGracePeriodSeconds': 60 * 60,
        'securityContext': {'runAsNonRoot': True, 'runAsUser': 1000, 'runAsGroup': 1000,
                            'fsGroup': 1000, 'seccompProfile': {'type': 'RuntimeDefault'}},
        'initContainers': [tailscale], 'containers': [command],
        'volumes': [
            {'name': 'credentials', 'secret': {'secretName': 'gpu-fleet', 'defaultMode': 0o440,
                                              'items': [{'key': 'database-url', 'path': 'database-url'}]}},
            {'name': 'pins', 'configMap': {'name': 'gpu-fleet-pins',
                                            'items': [{'key': 'pins.json', 'path': 'pins.json'}]}},
            {'name': 'tailscale-auth', 'secret': {'secretName': 'gpu-fleet-tailscale', 'defaultMode': 0o440,
                                                 'items': [{'key': 'auth-key', 'path': 'auth-key'}]}},
            {'name': 'tailscale-socket', 'emptyDir': {'sizeLimit': '1Mi'}},
            {'name': 'tailscale-state', 'emptyDir': {'medium': 'Memory', 'sizeLimit': '16Mi'}},
            {'name': 'tailscale-tmp', 'emptyDir': {'sizeLimit': '64Mi'}},
        ],
    }
    # Project only the registration keys, even when the fleet mounts an entire Secret.
    for volume in pod['volumes']:
        if 'emptyDir' in volume:
            continue
        source = named(fleet['volumes'], volume['name'])
        kind, field = ('secret', 'secretName') if 'secret' in volume else ('configMap', 'name')
        expected, actual = volume[kind], source[kind]
        if actual[field] != expected[field]:
            raise CliError(f"check the {volume['name']} volume in {SOURCE}")
        if 'items' in actual:
            paths = {item['path']: item['key'] for item in actual['items']}
            if any(paths.get(item['path']) != item['key'] for item in expected['items']):
                raise CliError(f"check the {volume['name']} keys in {SOURCE}")

    # Keep the terminal Job until a reviewed removal. TTL or Argo hooks could replay a reset.
    return {'apiVersion': 'batch/v1', 'kind': 'Job',
            'metadata': {'name': 'register-instance', 'namespace': 'gpu-inference'},
            'spec': {'activeDeadlineSeconds': 10800, 'backoffLimit': 0, 'podReplacementPolicy': 'Failed',
                     'template': {'spec': pod}}}


def manual_registration_app(app):
    spec = app['spec']
    # Argo uses sources instead of source whenever the list is populated.
    if spec.get('sources') or 'automated' in spec.get('syncPolicy', {}):
        return False
    source = spec['source']
    directory = source.get('directory', {})
    return (
        app['kind'] == 'Application' and app['metadata']['name'] == 'gpu-registration'
        and app['metadata']['namespace'] == 'argocd'
        and spec['destination']['server'] == 'https://kubernetes.default.svc'
        and spec['destination']['namespace'] == 'gpu-inference'
        and source['repoURL'] == 'https://github.com/Gradiated/infrastructure.git'
        and source['targetRevision'] == 'main' and source['path'] == OUTPUT.parent.as_posix()
        and directory.get('include') == OUTPUT.name and not directory.get('exclude')
        and not directory.get('recurse')
    )


def run(ctx: Context) -> Result:
    args = ctx.args
    if not re.fullmatch(IDS[args.provider], args.instance_id):
        raise UsageError(f'invalid {args.provider} instance ID')
    if args.aws_account_id is not None and (args.provider != 'aws' or not re.fullmatch(r'[0-9]{12}', args.aws_account_id)):
        raise UsageError('--aws-account-id requires an AWS registration and a 12-digit account ID')
    arguments = ['--provider', args.provider, '--instance-id', args.instance_id]
    if args.reset_running_pod:
        if args.confirm_instance_id != args.instance_id:
            raise UsageError('reset requires --confirm-instance-id matching --instance-id exactly')
        arguments.extend(['--reset-running-pod', '--confirm-instance-id', args.instance_id])
    elif args.confirm_instance_id is not None:
        raise UsageError('--confirm-instance-id requires --reset-running-pod')

    try:
        import yaml
    except ImportError:
        raise DependencyMissing('PyYAML', 'run `mise run python:deps`') from None
    root = Path(args.infra_root).expanduser().resolve()
    target = root / OUTPUT
    try:
        docs = yaml.safe_load_all((root / SOURCE).read_text())
        fleet, = (doc['spec']['template']['spec'] for doc in docs if doc and doc.get('kind') == 'Deployment'
                  and doc['metadata']['name'] == 'gpu-fleet' and doc['metadata']['namespace'] == 'gpu-inference')
        manifest = job(fleet, arguments, args.provider, args.aws_account_id)
        rendered = yaml.safe_dump(manifest, sort_keys=False, width=120)
        if args.write:
            app = yaml.safe_load((root / APPLICATION).read_text())
            if not manual_registration_app(app) or target.parent.resolve() != target.parent:
                raise CliError(f'expected a dedicated manual gpu-registration Application in {APPLICATION}')
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('x') as output:
                output.write(rendered)
    except FileExistsError:
        raise CliError(f'{target} already exists', hint='review and remove the previous Job through Git first') from None
    except OSError as error:
        raise CliError(f'cannot access {error.filename}: {error.strerror}') from None
    except (yaml.YAMLError, KeyError, TypeError, ValueError, AttributeError):
        raise CliError(f'check the fleet Deployment in {SOURCE} and registration Application in {APPLICATION}') from None
    return Result(data={'path': str(target), 'written': args.write, 'manifest': manifest},
                  text=f'Created {target} for review. No cluster changes.' if args.write else rendered.rstrip())


def register(gpu, common) -> None:
    parser = leaf(gpu, 'register-instance', run, Meta(
        'Preview a GPU registration Job or create its manifest once with --write (refuses existing files)',
        effects='write', network=False), common)
    parser.add_argument('--infra-root', action=Once, required=True, help='local infrastructure checkout')
    parser.add_argument('--provider', action=Once, choices=tuple(IDS), required=True, help='GPU provider')
    parser.add_argument('--aws-account-id', action=Once, help='select a configured GPU account for AWS registration')
    parser.add_argument('--instance-id', action=Once, required=True, help='AWS instance ID or RunPod pod ID')
    parser.add_argument('--reset-running-pod', action=Once, nargs=0, help='request an authorized destructive reset')
    parser.add_argument('--confirm-instance-id', action=Once, help='repeat the exact instance ID to confirm reset')
    parser.add_argument('--write', action='store_true', help=f'create {OUTPUT} without overwriting an existing Job')
