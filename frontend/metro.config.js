const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// expo-sqlite's web build ships a wa-sqlite WebAssembly binary.
// Metro must treat .wasm as an asset or the web bundle fails to resolve it.
config.resolver.assetExts.push('wasm');

// Metro bundles every icon in the package entry points. Keep web exports explicit.
const webIcons = {
  'phosphor-react-native': require.resolve('./src/icons/phosphor.web.js'),
  'lucide-react-native': require.resolve('./src/icons/lucide.web.js'),
};
config.resolver.resolveRequest = (context, name, platform) => {
  if (platform === 'web' && Object.hasOwn(webIcons, name)) {
    return { type: 'sourceFile', filePath: webIcons[name] };
  }
  return context.resolveRequest(context, name, platform);
};

module.exports = config;
