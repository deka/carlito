import gherkinGrammar from '@shikijs/langs/gherkin';
import hclGrammar from '@shikijs/langs/hcl';
import terraformGrammar from '@shikijs/langs/terraform';
import {
  ExtensionHostKind,
  registerExtension,
  type IExtensionManifest,
} from '@codingame/monaco-vscode-api/extensions';

function grammarBlobUrl(grammar: unknown): string {
  return URL.createObjectURL(new Blob([JSON.stringify(grammar)], { type: 'application/json' }));
}

const manifest: IExtensionManifest = {
  name: 'carlo-grammars',
  displayName: 'Carlo Bundled Syntaxes',
  description: 'Syntax highlighting bundled with Carlo for languages VS Code does not ship (HCL, Terraform, Gherkin)',
  categories: ['Programming Languages'],
  version: '1.0.0',
  publisher: 'carlo',
  engines: { vscode: '*' },
  contributes: {
    languages: [
      {
        id: 'hcl',
        aliases: ['HCL', 'hcl'],
        extensions: ['.hcl'],
      },
      {
        id: 'terraform',
        aliases: ['Terraform', 'tf', 'tfvars'],
        extensions: ['.tf', '.tfvars'],
      },
      {
        id: 'gherkin',
        aliases: ['Gherkin', 'feature'],
        extensions: ['.feature'],
      },
    ],
    grammars: [
      {
        language: 'hcl',
        scopeName: 'source.hcl',
        path: './grammars/hcl.tmLanguage.json',
      },
      {
        language: 'terraform',
        scopeName: 'source.hcl.terraform',
        path: './grammars/terraform.tmLanguage.json',
      },
      {
        language: 'gherkin',
        scopeName: 'text.gherkin.feature',
        path: './grammars/gherkin.tmLanguage.json',
      },
    ],
  },
};

const { registerFileUrl, whenReady } = registerExtension(
  manifest,
  ExtensionHostKind.LocalWebWorker,
  { system: true },
);

registerFileUrl('./grammars/hcl.tmLanguage.json', grammarBlobUrl(hclGrammar[0]));
registerFileUrl('./grammars/terraform.tmLanguage.json', grammarBlobUrl(terraformGrammar[0]));
registerFileUrl('./grammars/gherkin.tmLanguage.json', grammarBlobUrl(gherkinGrammar[0]));

export { whenReady as bundledGrammarsReady };
