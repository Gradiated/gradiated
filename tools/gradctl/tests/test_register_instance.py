"""Offline registration previews and the manual GitOps write boundary."""

import json
from pathlib import Path
import tempfile
import unittest

import _path  # noqa: F401
from gradctl import cli, register_instance as registration
from gradctl.core import CliError, Context, UsageError

try:
    import yaml
except ImportError:
    yaml = None


class RegistrationFixture(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.target = self.root / registration.OUTPUT
        self.parser = cli.build_parser()

    def render(self, *flags, provider='runpod', instance='sample123'):
        args = self.parser.parse_args(['gpu', 'register-instance', '--infra-root', str(self.root),
                                       '--provider', provider, '--instance-id', instance, *flags])
        self.assertFalse(args.meta.network)
        return args.run(Context(args, args.command_path, False))


class CommandTests(RegistrationFixture):
    def test_rejects_bad_ids_and_ambiguous_resets(self):
        for provider, instance in [('aws', 'sample123'), ('aws', 'i-123'), ('runpod', 'a;b'), ('runpod', 'A')]:
            with self.assertRaises(UsageError):
                self.render(provider=provider, instance=instance)
        for flags in [['--reset-running-pod'], ['--confirm-instance-id', 'sample123'],
                      ['--reset-running-pod', '--confirm-instance-id', 'other'],
                      ['--reset-running-pod', '--confirm-instance-id', 'other', '--confirm-instance-id', 'sample123'],
                      ['--reset-running-pod', '--instance-id', 'other', '--confirm-instance-id', 'other']]:
            with self.assertRaises(UsageError):
                self.render(*flags)
        self.assertFalse(self.target.exists())


@unittest.skipUnless(yaml, 'manifest generation needs PyYAML')
class RegistrationTests(RegistrationFixture):
    def setUp(self):
        super().setUp()
        self.source = self.root / registration.SOURCE
        self.application = self.root / registration.APPLICATION
        self.source.parent.mkdir(parents=True)
        self.application.parent.mkdir(parents=True)
        self.settings = {key: 'fixture' for key in registration.FLEET_ENV}
        self.settings.update(DATABASE_URL_FILE='/var/run/gpu-fleet/database-url',
                             PINS_FILE='/etc/gpu-fleet/pins.json', TAILSCALE_SOCKS5_PORT='1055',
                             TAILSCALE_LOCALAPI_SOCKET='/var/run/tailscale/tailscaled.sock',
                             AWS_REGION='us-east-1', AWS_GPU_OPERATOR_ROLE_ARNS='arn:aws:iam::000000000000:role/operator',
                             FLEET_ACCOUNTS='aws/000000000000,runpod/test')
        self.image = 'test/product@sha256:' + 'a' * 64
        self.tailscale = 'test/tailscale@sha256:' + 'b' * 64
        pod = {'volumes': [{'name': 'credentials', 'secret': {'secretName': 'gpu-fleet'}},
                           {'name': 'tailscale-auth', 'secret': {'secretName': 'gpu-fleet-tailscale'}},
                           {'name': 'pins', 'configMap': {'name': 'gpu-fleet-pins'}}],
               'containers': [{'name': 'gpu-fleet', 'image': self.image,
                               'env': [{'name': k, 'value': v} for k, v in
                                       dict(self.settings, HOST_KEYS_DIRECTORY='/keys', MODE='act').items()]}],
               'initContainers': [{'name': 'tailscale', 'image': self.tailscale,
                                   'resources': {'limits': {'memory': '128Mi', 'cpu': '200m'}}}]}
        deployment = {'kind': 'Deployment', 'metadata': {'name': 'gpu-fleet', 'namespace': 'gpu-inference'},
                      'spec': {'template': {'spec': pod}}}
        self.source.write_text(yaml.safe_dump_all([{'kind': 'ServiceAccount'}, deployment]))
        self.app = {'kind': 'Application', 'metadata': {'name': 'gpu-registration', 'namespace': 'argocd'},
                    'spec': {'source': {'repoURL': 'https://github.com/Gradiated/infrastructure.git',
                                        'targetRevision': 'main', 'path': registration.OUTPUT.parent.as_posix(),
                                        'directory': {'include': 'register-instance.yaml'}},
                             'destination': {'server': 'https://kubernetes.default.svc', 'namespace': 'gpu-inference'}}}

    def test_preview_is_an_inert_file_with_no_retries_or_reconciliation_triggers(self):
        result = self.render(provider='aws', instance='i-1234abcd')
        self.assertFalse(self.target.exists())
        job = yaml.safe_load(result.text)
        self.assertEqual(job, result.data['manifest'])
        self.assertEqual(job['metadata'], {'name': 'register-instance', 'namespace': 'gpu-inference'})
        spec = job['spec']
        self.assertEqual(spec['backoffLimit'], 0)
        self.assertEqual(spec['podReplacementPolicy'], 'Failed')
        self.assertEqual(spec['activeDeadlineSeconds'], 10800)
        self.assertNotIn('ttlSecondsAfterFinished', spec)
        pod = spec['template']['spec']
        self.assertEqual(pod['restartPolicy'], 'Never')
        self.assertFalse(pod['automountServiceAccountToken'])
        self.assertEqual(pod['serviceAccountName'], 'gpu-fleet')
        main, = pod['containers']
        sidecar, = pod['initContainers']
        self.assertEqual((main['image'], sidecar['image']), (self.image, self.tailscale))
        self.assertEqual(main['command'], ['node', 'services/gpu-fleet/dist/register-instance.js'])
        self.assertEqual(main['args'], ['--provider', 'aws', '--instance-id', 'i-1234abcd'])
        self.assertEqual({e['name']: e['value'] for e in main['env']}, self.settings)
        self.assertEqual(sidecar['restartPolicy'], 'Always')
        self.assertIn('TS_SOCKET', str(sidecar['startupProbe']))
        side_env = {e['name']: e.get('value') for e in sidecar['env']}
        self.assertEqual(side_env['TS_HOSTNAME'], '$(POD_NAME)')
        self.assertEqual(side_env['TS_KUBE_SECRET'], '')
        self.assertEqual(side_env['TS_SOCKET'], self.settings['TAILSCALE_LOCALAPI_SOCKET'])
        self.assertEqual({v['name'] for v in main['volumeMounts']}, {'pins', 'credentials', 'tailscale-socket'})
        self.assertTrue(all(v['readOnly'] for v in main['volumeMounts']))
        self.assertNotIn('credentials', {v['name'] for v in sidecar['volumeMounts']})
        self.assertEqual({v['secret']['secretName']: [i['key'] for i in v['secret']['items']]
                          for v in pod['volumes'] if 'secret' in v},
                         {'gpu-fleet': ['database-url'], 'gpu-fleet-tailscale': ['auth-key']})
        for container in [main, sidecar]:
            self.assertEqual(container['securityContext']['capabilities']['drop'], ['ALL'])
            self.assertFalse(container['securityContext']['allowPrivilegeEscalation'])

    def test_only_selected_aws_role_reaches_the_job(self):
        second = 'arn:aws:iam::111122223333:role/operator'
        self.source.write_text(self.source.read_text().replace('runpod/test', 'aws/111122223333,runpod/test')
                               .replace('role/operator', 'role/operator,' + second))
        aws = dict(provider='aws', instance='i-1234abcd')
        with self.assertRaises(UsageError):
            self.render(**aws)
        with self.assertRaises(CliError):
            self.render('--aws-account-id', '999999999999', **aws)
        with self.assertRaises(UsageError):
            self.render('--aws-account-id', '111122223333')
        job = self.render('--aws-account-id', '111122223333', **aws).data['manifest']
        env = job['spec']['template']['spec']['containers'][0]['env']
        self.assertEqual([e['value'] for e in env if e['name'] == 'AWS_GPU_OPERATOR_ROLE_ARNS'], [second])
        self.assertNotIn('AWS_GPU_REGION', str(env))

    def test_rejects_indirect_aws_settings(self):
        _, deployment = yaml.safe_load_all(self.source.read_text())
        env = deployment['spec']['template']['spec']['containers'][0]['env']
        env.append({'name': 'AWS_GPU_REGION', 'valueFrom': {'fieldRef': {'fieldPath': 'metadata.name'}}})
        self.source.write_text(yaml.safe_dump(deployment))
        with self.assertRaisesRegex(CliError, 'literal AWS_GPU_REGION'):
            self.render(provider='aws', instance='i-1234abcd')

    def test_runpod_requires_no_aws_overrides(self):
        self.source.write_text(self.source.read_text().replace('AWS_GPU_OPERATOR_ROLE_ARNS', 'UNRELATED')
                               .replace('aws/000000000000,runpod/test', 'runpod/test'))
        pod = self.render().data['manifest']['spec']['template']['spec']
        self.assertNotIn('AWS_GPU_', str(pod))
        self.assertEqual(pod['terminationGracePeriodSeconds'], 3600)
        with self.assertRaises(CliError):
            self.render(provider='aws', instance='i-1234abcd')

    def test_registration_rejects_mismatched_fleet_sources(self):
        _, deployment = yaml.safe_load_all(self.source.read_text())
        volumes = deployment['spec']['template']['spec']['volumes']
        for index, kind, replacement in [
            (0, 'secret', {'secretName': 'other'}),
            (1, 'secret', {'secretName': 'gpu-fleet-tailscale',
                           'items': [{'path': 'auth-key', 'key': 'different'}]}),
            (2, 'configMap', {'name': 'other-pins'}),
        ]:
            original = volumes[index][kind]
            volumes[index][kind] = replacement
            self.source.write_text(yaml.safe_dump(deployment))
            with self.assertRaises(CliError):
                self.render()
            volumes[index][kind] = original

    def test_registration_directory_cannot_redirect_writes(self):
        self.application.write_text(yaml.safe_dump(self.app))
        self.target.parent.parent.mkdir(parents=True)
        self.target.parent.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(CliError):
            self.render('--write')
        self.assertFalse((self.root / self.target.name).exists())

    def test_write_requires_a_single_manual_source_selecting_only_the_job(self):
        source = self.app['spec']['source']
        changes = [
            {'syncPolicy': {'automated': {}}},
            {'sources': [{**source, 'path': 'other'}]},
            {'destination': {'namespace': 'gpu-inference', 'server': 'https://other.example'}},
            {'source': {**source, 'repoURL': 'https://github.com/Gradiated/other.git'}},
            {'source': {**source, 'targetRevision': 'other'}},
            {'source': {**source, 'path': 'gpu-inference'}},
            {'source': {**source, 'directory': {'include': '*.yaml'}}},
            {'source': {**source, 'directory': {**source['directory'], 'exclude': '*.yaml'}}},
            {'source': {**source, 'directory': {**source['directory'], 'recurse': True}}},
        ]
        for change in changes:
            with self.subTest(change=change):
                app = {**self.app, 'spec': {**self.app['spec'], **change}}
                self.application.write_text(json.dumps(app))
                with self.assertRaises(CliError):
                    self.render('--write')
                self.assertFalse(self.target.exists())

    def test_requires_manual_application_and_exclusive_write(self):
        with self.assertRaises(CliError):
            self.render('--write')
        self.application.write_text(yaml.safe_dump(self.app))
        flags = ['--reset-running-pod', '--confirm-instance-id', 'sample123']
        result = self.render('--write', *flags)
        self.assertTrue(result.data['written'])
        original = self.target.read_text()
        job = yaml.safe_load(original)
        self.assertEqual(job['spec']['template']['spec']['containers'][0]['args'][-3:], flags)
        with self.assertRaises(CliError):
            self.render('--write')
        self.assertEqual(self.target.read_text(), original)

    def test_unpinned_or_incomplete_fleet_cannot_generate_a_job(self):
        original = self.source.read_text()
        for old in [self.image, self.tailscale, 'FLEET_ACCOUNTS']:
            self.source.write_text(original.replace(old, 'missing'))
            with self.assertRaises(CliError):
                self.render()
