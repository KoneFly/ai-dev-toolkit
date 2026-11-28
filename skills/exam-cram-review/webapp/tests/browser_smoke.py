"""Generic browser regression; fake course and AI only, with no personal profiles.

python -m pip install playwright
python -m playwright install chromium
python skills/exam-cram-review/webapp/tests/browser_smoke.py

Optional --vendor-dir points to pre-downloaded copies of the existing CDN libraries.
"""
import argparse
import json
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1]
MOCK = """() => {
  window.aiCalls=[];
  AIClient.isConfigured=()=>true;
  AIClient.streamChat=(messages,onDelta,onDone,onError)=>new Promise(resolve=>{
    const call={messages,full:''};
    call.delta=text=>{call.full+=text;onDelta(text,call.full);};
    call.finish=text=>{if(text!==undefined)call.full=text;onDone(call.full);resolve();};
    call.fail=()=>{onError(new Error('Simulated interruption'));resolve();};
    aiCalls.push(call);
  });
}"""


def fixture():
    chapters={}
    for cid in ['01','02']:
        chapters[cid]={'id':cid,'slug':cid+'_example','number':int(cid),'name':'示例章节'+cid,'star':3,'deps':[],
            'keypoints':[{'title':'状态与旧值','star':3,'body':'旧值表示时钟沿之前保存的状态。\n\n例如 $Q_1^+=D_1$。'}],
            'examples':[{'title':'例题'+str(i+1),'body':'> 求一个简单的示例结果。\n\n使用公式 $Y=AB$。'} for i in range(3)],
            'quizQuestions':[{'title':'自测'+str(i+1),'question':f'示例{cid}第{i+1}题：计算 $Y=AB$。','answer':'答案为 $Y=0$。'} for i in range(5)],
            'formulas':[],'examMapping':''}
    return {'chapters':chapters}


def current(page):
    return page.locator('.quiz-question-tile[aria-current="true"]').get_attribute('data-key')


def finish(page, text):
    page.evaluate('text=>aiCalls.at(-1).finish(text)',text)
    page.wait_for_function("!document.querySelector('#quiz-discussion .ai-followup-send')?.disabled")
    page.evaluate("async()=>{for(const record of await AIStudy.history('example-course')){const entry=await AIStudy.open(record.meta);await entry.done;}}")


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--vendor-dir',type=Path)
    args=parser.parse_args();checks=[];errors=[];requests=[]
    with tempfile.TemporaryDirectory(prefix='study-ui-smoke-') as tmp, sync_playwright() as p:
        course_dir=Path(tmp)/'example-course';course_dir.mkdir()
        (course_dir/'data.json').write_text(json.dumps(fixture(),ensure_ascii=False),encoding='utf-8')
        browser=p.chromium.launch(headless=True)
        context=browser.new_context(viewport={'width':1440,'height':1000},accept_downloads=True)
        context.route('https://fonts.googleapis.com/**',lambda route:route.abort())
        context.route('https://fonts.gstatic.com/**',lambda route:route.abort())
        if args.vendor_dir:
            def vendor(route):
                url=route.request.url
                if 'katex@' in url:rel=url.split('/dist/',1)[1].replace('contrib/','')
                elif 'marked@' in url:rel='marked.min.js'
                elif 'cytoscape-node-html-label@' in url:rel='cytoscape-node-html-label.min.js'
                elif 'cytoscape@' in url:rel='cytoscape.min.js'
                else:route.abort();return
                target=(args.vendor_dir/rel).resolve()
                if not target.is_relative_to(args.vendor_dir.resolve()) or not target.is_file():route.abort();return
                route.fulfill(path=str(target))
            context.route('https://cdn.jsdelivr.net/**',vendor)
        page=context.new_page();page.on('pageerror',lambda error:errors.append(str(error)))
        page.on('request',lambda request:requests.append(request.url))
        page.goto((WEB/'index.html').as_uri(),wait_until='networkidle')
        page.locator('#dir-picker').set_input_files(str(course_dir))
        page.wait_for_function("Object.keys(App.state.chapters || {}).length===2")
        page.evaluate("AIClient.saveConfig({preset:'custom',baseURL:'https://api.example.invalid/v1',apiKey:'not-a-real-key',model:'test-model'})")
        page.evaluate(MOCK)
        page.evaluate("App.openQuizForChapter('01',3)")
        page.locator('#quiz-reveal').click()
        page.locator('#quiz-chapter-list [data-ch-id="02"]').click()
        page.locator('.quiz-question-tile[data-key="q-2"]').click()
        page.locator('[data-view="read"]').click();page.locator('[data-view="practice"]').click()
        assert current(page)=='q-2'
        page.locator('#quiz-chapter-list [data-ch-id="01"]').click()
        assert current(page)=='q-3' and page.locator('#quiz-answer').is_visible()
        page.reload(wait_until='networkidle');page.evaluate(MOCK)
        assert current(page)=='q-3' and page.locator('#quiz-answer').is_visible()
        page.locator('#quiz-shuffle').click()
        order=page.evaluate("App.state.readingContext.practicePositions['01'].quiz.order")
        page.reload(wait_until='networkidle');page.evaluate(MOCK)
        assert page.evaluate("App.state.readingContext.practicePositions['01'].quiz.order")==order
        page.locator('#quiz-shuffle').click()
        checks.append('chapter, mode, revealed answer and random order survive navigation/reload')
        page.evaluate("()=>{App.state.aiQuestionBank['01']={questions:[{id:'generated-one',title:'AI 示例',question:'生成题的已知条件',answer:'生成题参考答案'}]};App.persist();}")
        page.locator('#quiz-mode-ai').click()
        assert page.locator('.quiz-question-tile').count()==1
        page.locator('#quiz-reveal').click()
        page.locator('#quiz-judge [data-judge="wrong"]').click()
        assert page.evaluate("App.state.mastery['01']['a-generated-one']")=='wrong'
        page.locator('#quiz-mode-quiz').click()
        assert page.locator('.quiz-question-tile').count()==5
        assert page.locator('#progress-text').inner_text()=='自测已练 0 / 10'
        assert 'AI 1/1' in page.locator('#progress-other-text').inner_text()
        page.locator('#quiz-reveal').click()
        page.locator('#quiz-judge [data-judge="right"]').click()
        page.wait_for_function("App.state.readingContext.quiz.key!=='q-3'")
        page.locator('[data-quiz-filter="right"]').click()
        assert page.locator('.quiz-question-tile').count()==1
        page.locator('[data-quiz-filter="all"]').click()
        page.locator('#quiz-mode-example').click()
        page.locator('.quiz-question-tile[data-key="e-2"]').click()
        page.locator('#quiz-mode-ai').click();page.locator('#quiz-mode-example').click()
        assert current(page)=='e-2'
        checks.append('independent self-test/example/AI keys, counters, filters and remembered modes')
        # Inline discussion, then a modal continuing the same saved record.
        page.locator('#quiz-reveal').click()
        page.wait_for_function("!document.querySelector('#quiz-discussion .ai-followup-send').disabled")
        page.locator('#quiz-discussion .ai-followup-question').fill('这一步为什么？')
        page.locator('#quiz-discussion .ai-followup-send').click()
        page.wait_for_function('aiCalls.length===1');finish(page,'第一步使用旧状态 $Q_1$。')
        page.locator('#quiz-discussion .ai-followup-question').fill('再举个例子')
        page.locator('#quiz-discussion .ai-followup-question').press('Control+Enter')
        page.wait_for_function('aiCalls.length===2')
        assert page.evaluate("aiCalls[1].messages.some(message=>message.role==='assistant'&&message.content.includes('旧状态'))")
        page.locator('[data-view="read"]').click()
        finish(page,'例如Q原来为0，本次采样后才更新。')
        page.locator('[data-view="practice"]').click()
        page.wait_for_function("document.querySelectorAll('#quiz-discussion .ai-thread-turn').length===2")
        page.locator('#quiz-judge [data-act="ai-explain"]').click()
        page.wait_for_function("document.querySelector('#ai-explain-content').textContent.includes('本次采样')")
        assert page.evaluate('aiCalls.length')==2
        page.locator('.modal-overlay .ai-explain-regenerate').click()
        page.wait_for_function('aiCalls.length===3');page.evaluate('aiCalls[2].fail()')
        page.wait_for_function("!document.querySelector('.modal-overlay .ai-explain-regenerate').disabled")
        assert '本次采样' in page.locator('#ai-explain-content').inner_text()
        with page.expect_download() as download:page.locator('.modal-overlay .ai-explain-export').click()
        exported=Path(tmp)/'discussion.md';download.value.save_as(exported)
        assert '这一步为什么' in exported.read_text(encoding='utf-8')
        assert 'not-a-real-key' not in exported.read_text(encoding='utf-8')
        assert 'api.example.invalid' not in exported.read_text(encoding='utf-8')
        page.locator('.modal-overlay .modal-cancel').click()
        page.reload(wait_until='networkidle');page.evaluate(MOCK)
        page.wait_for_function("document.querySelectorAll('#quiz-discussion .ai-thread-turn').length>=2")
        assert page.evaluate('aiCalls.length')==0
        checks.append('cached follow-ups share context, survive closed views/reload, export, retain old answers on retry failure')
        # Real selection UI in the reading panel.
        page.locator('[data-view="read"]').click()
        page.locator('.knowledge-card-header').first.click()
        page.locator('.knowledge-card-body').first.evaluate("""root=>{
          const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node;
          while(node=walker.nextNode()){
            const start=node.textContent.indexOf('旧值');if(start<0)continue;
            const range=document.createRange();range.setStart(node,start);range.setEnd(node,start+2);
            getSelection().removeAllRanges();getSelection().addRange(range);
            node.parentElement.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));return;
          }
          throw new Error('fixture selection missing');
        }""")
        page.locator('#reader-ai-selection').click()
        page.wait_for_function('aiCalls.length===1')
        page.evaluate("aiCalls[0].finish('旧值就是更新之前的值。')")
        page.wait_for_function("document.querySelector('.reader-ai-status').textContent.includes('已保存在')")
        page.locator('.reader-ai-font-up').click()
        assert page.locator('.reader-ai-font-value').inner_text()=='18px'
        page.locator('.reader-ai-maximize').click()
        assert page.locator('.reader-ai-maximize').get_attribute('aria-pressed')=='true'
        page.set_viewport_size({'width':390,'height':844})
        box=page.locator('#reader-ai-panel').bounding_box()
        assert box['x']>=0 and box['x']+box['width']<=390
        assert box['y']>=0 and box['y']+box['height']<=844
        page.locator('.reader-ai-close').click()
        checks.append('real passage selection, cached assistant, font sizing and narrow-screen maximize')
        math=page.evaluate(r"""()=>{
          const holder=document.createElement('div');document.body.appendChild(holder);
          holder.innerHTML=StudyMarkdown.parse('**bold** $Q_1^+=D_1$\n\n|x|y|\n|---|---|\n|$|e| \\le \\Delta/2$|error|\n\n`$literal$`');
          renderMathInElement(holder,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],throwOnError:true});
          const result={formulas:holder.querySelectorAll('.katex').length,columns:holder.querySelectorAll('tbody td').length,code:holder.querySelector('code').textContent};holder.remove();return result;
        }""")
        assert math=={'formulas':2,'columns':2,'code':'$literal$'}
        assert not any('/chat/completions' in url for url in requests)
        assert page.evaluate("AIClient.loadConfig().apiKey")=='not-a-real-key'
        assert not errors,errors
        checks.append('LaTeX underscores/table pipes and literal code survive Markdown rendering')
        browser.close()
    print(json.dumps({'status':'pass','checks':checks,'browserErrors':errors,'realModelRequests':0,'personalDataUsed':False},ensure_ascii=False,indent=2))


if __name__=='__main__':main()
