"""Copy a reviewed bundle and render its LaunchAgent. Never start any application."""
import argparse
import hashlib
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
LABEL = 'local.t3-window-helper'
NAME = 'T3WindowHelper.app'
EXEC = 'Contents/MacOS/T3WindowHelper'
TARGET = '/Applications/T3 Code (Beta).app'


def require(ok, why):
    if not ok:
        raise SystemExit(why)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_tree(directory, expected):
    require(directory.is_dir() and not directory.is_symlink(), 'Missing app or symbolic link')
    files = {}
    for p in directory.rglob('*'):
        require(not p.is_symlink(), 'Unexpected symbolic link')
        if p.is_dir():
            continue
        require(p.is_file(), 'Unexpected non-regular file')
        files[f'{NAME}/{p.relative_to(directory)}'] = digest(p)
    require(files == expected, 'Bundle differs from approved manifest')
    require(os.access(directory / EXEC, os.X_OK), 'Helper is not executable')
    subprocess.run(['/usr/bin/codesign', '--verify', '--strict',
                    '-R=identifier "' + LABEL + '"', directory], check=True)
    info = plistlib.loads((directory / 'Contents/Info.plist').read_bytes())
    leaf = info.get('TargetLeaf', '')
    require(info.get('CFBundleIdentifier') == LABEL and re.fullmatch('[0-9a-f]{40}', leaf),
            'Missing identity pin')
    subprocess.run(['/usr/bin/codesign', '--verify', '--strict',
                    f'-R=identifier "com.t3tools.t3code" and certificate leaf = H"{leaf}"', TARGET], check=True)


def prepare(directory):
    require(directory.resolve() == directory, 'Unexpected link in destination')
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    st = directory.stat()
    require(st.st_uid == os.getuid() and not st.st_mode & 0o022, 'Unsafe destination ownership or mode')


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('build')
    parser.add_argument('manifest_sha256')
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument('--stage', metavar='NAME', help='Use a private sandbox under tmp/')
    modes.add_argument('--install', action='store_true', help='Write to this user’s real home, without loading')
    args = parser.parse_args()
    require(re.fullmatch(r'[a-zA-Z0-9_-]+', args.build), 'Invalid build name')
    build = HERE / args.build
    require(build.resolve() == build, 'Unexpected build symlink')
    manifest = build / 'bundle.sha256'
    require(digest(manifest) == args.manifest_sha256, 'Unexpected manifest digest')
    expected = {}
    for line in manifest.read_text().splitlines():
        sha, name = line.split('  ', 1)
        require(name not in expected and re.fullmatch('[a-f0-9]{64}', sha), 'Malformed manifest')
        expected[name] = sha
    check_tree(build / NAME, expected)
    if args.install:
        home = Path.home()
    else:
        require(re.fullmatch(r'[a-zA-Z0-9_-]+', args.stage), 'Invalid staging name')
        home = HERE / 'tmp' / args.stage
        prepare(home)
    directory = home / 'Library/Application Support/T3WindowHelper'
    agents = home / 'Library/LaunchAgents'
    destination = directory / NAME
    launch = agents / (LABEL + '.plist')
    template = plistlib.loads((HERE / (LABEL + '.plist.in')).read_bytes())
    require(template == dict(Label=LABEL, ProgramArguments=['__ABSOLUTE_HELPER_PATH__', '--run',
        '__PRIVATE_STATE_DIRECTORY__/windows.json'], LimitLoadToSessionType='Aqua',
        RunAtLoad=True, KeepAlive=False, ProcessType='Interactive'), 'Unexpected launch template')
    template['ProgramArguments'] = [str(destination / EXEC), '--run', str(directory / 'windows.json')]
    data = plistlib.dumps(template)
    prepare(directory)
    require(not directory.stat().st_mode & 0o077, 'State directory must be private')
    prepare(agents)
    require(not launch.is_symlink() and not destination.is_symlink(), 'Destination is a symbolic link')
    if launch.exists():
        require(launch.is_file() and launch.read_bytes() == data, 'Existing agent differs, refusing replacement')
    if not destination.exists():
        shutil.copytree(build / NAME, destination, symlinks=True)
    check_tree(destination, expected)
    if not launch.exists():
        with launch.open('xb') as f:
            f.write(data)
    require(launch.read_bytes() == data, 'Agent verification failed')
    subprocess.run(['/usr/bin/plutil','-lint','-s',launch], check=True)
    print('PASS verified copied app and LaunchAgent, no launch or registration')


if __name__ == '__main__':
    main()
