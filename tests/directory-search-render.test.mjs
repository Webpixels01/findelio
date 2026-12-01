import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
const compile = path => ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText
  .replace(/from ['"](react\/jsx-runtime|react|next-intl)['"]/g,(_,name)=>`from ${JSON.stringify(import.meta.resolve(name))}`);
const keywordUri = 'data:text/javascript;base64,'+Buffer.from(compile('components/directory-keyword-search.tsx')).toString('base64');
const formSource = compile('components/search-form.tsx')
  .replace('"@/components/directory-keyword-search"',JSON.stringify(keywordUri))
  .replace(/import \{[^}]+\} from "@\/lib\/directus";/,'const getCantons = async()=>[]; const getIndustries = async()=>[]; const getSpokenLanguages = async()=>[];')
  .replace('import { getTranslations } from "next-intl/server";','const getTranslations = async()=>key=>globalThis.__searchMessages.Search[key];');
const {default:SearchForm} = await import('data:text/javascript;base64,'+Buffer.from(formSource).toString('base64'));
test('search form renders all five filters, translated labels and one submit button in all supported languages',async()=>{
  for(const locale of ['de-ch','en','sk','cs','hu','pl','ru','pt-pt','ro','vi','it','fr','uk','bs','sr','sl']){
    const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));globalThis.__searchMessages=messages;
    const errors=[];
    const form=await SearchForm({locale,values:{q:'Müller & Co'}});
    const html=renderToStaticMarkup(React.createElement(NextIntlClientProvider,{locale,messages,timeZone:'Europe/Zurich',onError:error=>errors.push(error)},form));
    assert.deepEqual(errors,[]);
    for(const name of ['sprache','branche','kanton','ort','q']) assert.ok(html.includes(`name="${name}"`));
    assert.equal((html.match(/type="submit"/g)||[]).length,1);
    assert.match(html,/value="Müller &amp; Co"/);
    assert.match(html,/role="combobox"/);
    assert.match(html,/maxLength="200"/i);
    assert.ok(html.includes(messages.Search.keyword));
    assert.ok(html.includes(`action="/${locale}/unternehmen#suchergebnisse"`));
    const compact = renderToStaticMarkup(React.createElement(NextIntlClientProvider,{locale,messages,timeZone:'Europe/Zurich'},await SearchForm({locale,compact:true})));
    assert.ok(compact.includes(`action="/${locale}/unternehmen#suchergebnisse"`));
    const t = createTranslator({locale,messages,namespace:'Home',onError:error=>errors.push(error)});
    const title = renderToStaticMarkup(React.createElement('h1',null,t.rich('title',{accent:text=>React.createElement('span',null,text)})));
    assert.match(title,/<span>[^<]+<\/span>/);
    assert.deepEqual(errors,[]);
  }
  delete globalThis.__searchMessages;
});

const resultsSource = compile('components/company-results.tsx')
  .replace('import { Link } from "@/i18n/navigation";', 'const Link = ({href,children}) => React.createElement("a",{href},children);')
  .replace('import { loadListingPage } from "@/app/actions/listings";', 'const loadListingPage = async()=>{ throw new Error("No fetch during server render"); };')
  .replace('"@/lib/listing-pagination"', JSON.stringify('data:text/javascript;base64,'+Buffer.from(compile('lib/listing-pagination.ts')).toString('base64')));
const {default:CompanyResults} = await import('data:text/javascript;base64,'+Buffer.from('import React from '+JSON.stringify(import.meta.resolve('react'))+';\n'+resultsSource).toString('base64'));

test('search targets the results after the filters for matches and empty results',()=>{
  const messages=JSON.parse(readFileSync(new URL('../messages/de-ch.json',import.meta.url),'utf8'));
  for(const count of [0,1]){
    const html=renderToStaticMarkup(React.createElement(NextIntlClientProvider,{locale:'de-ch',messages,timeZone:'Europe/Zurich'},
      React.createElement(CompanyResults,{
        locale:'de-ch',filters:{q:'Müller',kanton:'ZH'},
        initial:{items:count?[{id:'one',card:React.createElement('article',null,'Matching company')}]:[],total:count,page:1,orderDate:'2026-12-01'},
      },React.createElement('form',{action:'/de-ch/unternehmen#suchergebnisse'},React.createElement('button',null,'Search')))));
    assert.equal((html.match(/id="suchergebnisse"/g)||[]).length,1);
    assert.ok(html.indexOf('</form>')<html.indexOf('id="suchergebnisse"'));
    assert.match(html,/id="suchergebnisse"[^>]*tabindex="-1"/);
    assert.ok(html.indexOf('id="suchergebnisse"')<html.indexOf('directory-results-count'));
    if(count) assert.ok(html.indexOf('directory-results-count')<html.indexOf('Matching company'));
    else {
      assert.ok(html.includes(messages.Results.noResults));
      assert.match(html,/href="\/unternehmen\?q=M%C3%BCller#suchergebnisse"/);
    }
  }
});
