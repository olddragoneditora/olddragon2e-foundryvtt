import fs from 'fs-extra';
import gulp from 'gulp';
import less from 'gulp-less';
import path from 'node:path';
import { rollup } from 'rollup';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

import rollupConfig from './rollup.config.mjs';

/********************/
/*  CONFIGURATION   */
/********************/

const packageId = 'olddragon2e';
const sourceDirectory = './src';
const distDirectory = './dist';
const stylesDirectory = `${sourceDirectory}/styles`;
const stylesExtension = 'less';
const sourceFileExtension = 'js';
const staticFiles = ['assets', 'fonts', 'lang', 'packs', 'templates', 'system.json', 'template.json'];

/********************/
/*      BUILD       */
/********************/

let cache;

/**
 * Build the distributable JavaScript code
 */
async function buildCode() {
  const config = rollupConfig();
  const bundle = await rollup({ ...config, cache });

  cache = bundle.cache;

  await bundle.write(config.output);
  await bundle.close();
}

/**
 * Build style sheets
 */
function buildStyles() {
  return gulp
    .src(`${stylesDirectory}/${packageId}.${stylesExtension}`)
    .pipe(less())
    .pipe(gulp.dest(`${distDirectory}/styles`));
}

/**
 * Copy static files
 */
async function copyFiles() {
  for (const file of staticFiles) {
    if (fs.existsSync(`${sourceDirectory}/${file}`)) {
      await fs.copy(`${sourceDirectory}/${file}`, `${distDirectory}/${file}`);
    }
  }

  await removePackSourceFolders();
}

/**
 * Remove folders matching "dist/packs/ ** /_source"
 */
async function removePackSourceFolders() {
  const packFolders = await fs.readdir(`${distDirectory}/packs`);
  for (const packFolder of packFolders) {
    const packSourceFolder = `${distDirectory}/packs/${packFolder}/_source`;
    if (fs.existsSync(packSourceFolder)) {
      console.log(`Removing ${packSourceFolder}`);
      await fs.remove(packSourceFolder);
    }
  }
}

/**
 * Watch for changes for each build step
 */
export function watch() {
  gulp.watch(`${sourceDirectory}/**/*.${sourceFileExtension}`, { ignoreInitial: false }, buildCode);
  gulp.watch(`${stylesDirectory}/**/*.${stylesExtension}`, { ignoreInitial: false }, buildStyles);
  gulp.watch(
    staticFiles.map((file) => `${sourceDirectory}/${file}`),
    { ignoreInitial: false },
    copyFiles,
  );
}

/**
 * Foundry rejects the entire package if a declared asset is missing.
 */
export async function verify() {
  const manifest = await fs.readJson(path.join(distDirectory, 'system.json'));
  const files = [
    ...manifest.scripts,
    ...manifest.esmodules,
    ...manifest.styles,
    ...manifest.languages.map((language) => language.path),
    ...manifest.packs.map((pack) => path.join(pack.path, 'CURRENT')),
    ...manifest.packs.map((pack) => pack.banner).filter(Boolean),
    ...(manifest.background ? [manifest.background] : []),
  ];

  for (const file of files) {
    const relative = file.replace(`systems/${packageId}/`, '');
    const target = path.join(distDirectory, relative);
    const stat = fs.statSync(target, { throwIfNoEntry: false });
    if (!stat?.isFile() || !stat.size) throw new Error(`Missing or empty package file: ${target}`);
  }
}

export const build = gulp.series(clean, gulp.parallel(buildCode, buildStyles, copyFiles), verify);

/********************/
/*      CLEAN       */
/********************/

/**
 * Remove built files from `dist` folder while ignoring source files
 */
export async function clean() {
  const files = [...staticFiles, 'module'];

  if (fs.existsSync(`${stylesDirectory}/${packageId}.${stylesExtension}`)) {
    files.push('styles');
  }

  console.log(' ', 'Files to clean:');
  console.log('   ', files.join('\n    '));

  for (const filePath of files) {
    await fs.remove(`${distDirectory}/${filePath}`);
  }
}

/********************/
/*       LINK       */
/********************/

/**
 * Get the data paths of Foundry VTT based on what is configured in `foundryconfig.json`
 */
function getDataPaths() {
  const config = fs.readJSONSync('foundryconfig.json');
  const dataPath = config?.dataPath;

  if (dataPath) {
    const dataPaths = Array.isArray(dataPath) ? dataPath : [dataPath];

    return dataPaths.map((dataPath) => {
      if (typeof dataPath !== 'string') {
        throw new Error(
          `Property dataPath in foundryconfig.json is expected to be a string or an array of strings, but found ${dataPath}`,
        );
      }
      if (!fs.existsSync(path.resolve(dataPath))) {
        throw new Error(`The dataPath ${dataPath} does not exist on the file system`);
      }
      return path.resolve(dataPath);
    });
  } else {
    throw new Error('No dataPath defined in foundryconfig.json');
  }
}

/**
 * Link build to User Data folder
 */
export async function link() {
  let destinationDirectory;
  if (fs.existsSync(path.resolve(sourceDirectory, 'system.json'))) {
    destinationDirectory = 'systems';
  } else {
    throw new Error('Could not find system.json');
  }

  const linkDirectories = getDataPaths().map((dataPath) =>
    path.resolve(dataPath, 'Data', destinationDirectory, packageId),
  );

  const argv = yargs(hideBin(process.argv)).option('clean', {
    alias: 'c',
    type: 'boolean',
    default: false,
  }).argv;
  const clean = argv.c;

  for (const linkDirectory of linkDirectories) {
    if (clean) {
      console.log(`Removing build in ${linkDirectory}.`);

      await fs.remove(linkDirectory);
    } else if (!fs.existsSync(linkDirectory)) {
      console.log(`Linking dist to ${linkDirectory}.`);
      await fs.ensureDir(path.resolve(linkDirectory, '..'));
      await fs.symlink(path.resolve(distDirectory), linkDirectory);
    } else {
      console.log(`Skipped linking to ${linkDirectory}, as it already exists.`);
    }
  }
}
