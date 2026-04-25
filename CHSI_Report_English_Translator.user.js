// ==UserScript==
// @name         学信网报告中英替换助手 (v1.11 稳定打印版)
// @namespace    http://tampermonkey.net/
// @version      1.10
// @description  自动提取学信网报告内容，支持双向编辑修改。回退打印功能以修复分页偏移问题，紧凑化UI，保留数据本地缓存和日期转换功能。
// @author       Gemini/wow
// @match        *://www.chsi.com.cn/xlcx/*
// @match        *://my.chsi.com.cn/archive/*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // =========================================================
    // 1. 配置区域与缓存管理
    // =========================================================

    const STYLE_CONFIG = {
        titleSize: "22px",
        labelWidth: "165px",
    };

    const CACHE_KEY = "CHSI_REPORT_TRANS_CACHE_V2";

    const STATIC_LABELS = {
        "报告标题": "Report Title", "更新日期": "Updated Date",
        "姓名": "Name", "性别": "Gender", "出生日期": "Date of Birth",
        "民族": "Ethnicity", "学校名称": "School", "层次": "Level",
        "专业": "Major", "学制": "Length of Schooling", "学历类别": "Category",
        "学习形式": "Form of Learning", "分院": "Campus", "系所": "Department",
        "入学日期": "Date of Admission", "学籍状态": "Student Status",
        "预计毕业日期": "Expected Graduation Date", "毕业日期": "Graduation Date",
        "证书编号": "Certificate No.", "毕（结）业": "Graduation Status",
        "校（院）长": "Principal"
    };

    const AUTO_TRANSLATE_VALUES = {
        "教育部学籍在线验证报告": "Online Verification Report of Student Record",
        "男": "Male", "女": "Female", "汉族": "Han",
        "计算机科学与技术": "Computer Science and Technology",
        "大学城校区": "Higher Education Mega Center Campus",
        "计算机学院": "School of Computer Science",
        "本科": "Undergraduate", "专科": "Junior College",
        "硕士": "Master", "博士": "Doctor",
        "普通高等教育": "Regular Higher Education",
        "普通全日制": "Regular Full-time", "全日制": "Full-time",
        "在籍（注册学籍）": "On Campus (Registered)",
        "4 年": "4 Years", "3 年": "3 Years", "2 年": "2 Years", "5 年": "5 Years"
    };

    const BOTTOM_NOTES = `
        1. This report is the query result of the student record electronic registration by the Ministry of Education.<br>
        2. If the content of the report is modified, the latest online verification result shall prevail.<br>
        3. Without the consent of the owner of the student record information, this report shall not be used for any purpose against the owner's will.<br>
        4. The validity period of the online verification is set by the report owner (1-6 months) and can be extended before it expires.
    `;

    const UI_CONTAINER_ID = 'chsi-trans-floating-ui';
    const REPORT_ITEM_SELECTOR = '.report-info-item, .report-info-item-my';
    const INIT_RETRY_DELAYS = [200, 600, 1200, 2000];

    const runtime = {
        initialized: false,
        uiMounted: false,
        isOpeningModal: false,
        isTransforming: false,
        isPrinting: false,
        lastUrl: window.location.href,
        observer: null,
        routeHooked: false,
        syncTimer: null,
        initRetryTimer: null,
        cleanupBound: false,
        historyOriginalPushState: null,
        historyOriginalReplaceState: null,
    };

    // 缓存读取与保存函数
    function loadCache() {
        try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } 
        catch (e) { return {}; }
    }

    function saveCache(dataMap) {
        localStorage.setItem(CACHE_KEY, JSON.stringify(dataMap));
    }

    // 日期转换函数 (保证输出格式为 Month DD, YYYY)
    function convertDateToEn(dateStr) {
        const match = dateStr.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
        if (match) {
            const year = match[1];
            const monthIndex = parseInt(match[2], 10) - 1;
            const day = parseInt(match[3], 10);
            const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
            return `${months[monthIndex]} ${day.toString().padStart(2, '0')}, ${year}`;
        }
        return dateStr;
    }

    function findReportContainer() {
        return document.querySelector('.xj-zxyz-res') || document.querySelector('.zxyz-res');
    }

    function hasReportDataReady() {
        if (findReportContainer()) return true;
        return document.querySelectorAll(REPORT_ITEM_SELECTOR).length > 0;
    }

    function getMaxZIndex(base) {
        let max = base || 9999;
        const nodes = document.querySelectorAll('body *');
        nodes.forEach(node => {
            const z = parseInt(window.getComputedStyle(node).zIndex, 10);
            if (!Number.isNaN(z)) {
                max = Math.max(max, z);
            }
        });
        return max;
    }

    function syncFloatingUIVisibility() {
        const container = document.getElementById(UI_CONTAINER_ID);
        if (!container) return;
        container.style.display = hasReportDataReady() ? 'flex' : 'none';
    }

    function queueUiSync(triggerRetry) {
        clearTimeout(runtime.syncTimer);
        runtime.syncTimer = setTimeout(() => {
            createFloatingUI();
            syncFloatingUIVisibility();
            if (triggerRetry && !hasReportDataReady()) {
                runUiSyncWithRetry(0);
            }
        }, 150);
    }

    function runUiSyncWithRetry(attempt) {
        createFloatingUI();
        syncFloatingUIVisibility();

        if (hasReportDataReady() || attempt >= INIT_RETRY_DELAYS.length) {
            return;
        }

        clearTimeout(runtime.initRetryTimer);
        runtime.initRetryTimer = setTimeout(() => {
            runUiSyncWithRetry(attempt + 1);
        }, INIT_RETRY_DELAYS[attempt]);
    }

    function handleRouteChange() {
        if (runtime.lastUrl === window.location.href) return;
        runtime.lastUrl = window.location.href;
        queueUiSync(true);
    }

    function hookRouteChanges() {
        if (runtime.routeHooked) return;

        runtime.historyOriginalPushState = history.pushState;
        runtime.historyOriginalReplaceState = history.replaceState;

        history.pushState = function() {
            const result = runtime.historyOriginalPushState.apply(this, arguments);
            handleRouteChange();
            return result;
        };

        history.replaceState = function() {
            const result = runtime.historyOriginalReplaceState.apply(this, arguments);
            handleRouteChange();
            return result;
        };

        window.addEventListener('popstate', handleRouteChange);
        window.addEventListener('hashchange', handleRouteChange);
        runtime.routeHooked = true;
    }

    function attachDomObserver() {
        if (runtime.observer || !document.body) return;

        runtime.observer = new MutationObserver(() => {
            const existing = document.getElementById(UI_CONTAINER_ID);
            const shouldDisplay = hasReportDataReady();
            const isHidden = existing ? existing.style.display === 'none' : true;
            if (!existing || (shouldDisplay && isHidden) || (!shouldDisplay && !isHidden)) {
                queueUiSync(false);
            }
        });

        runtime.observer.observe(document.body, {
            childList: true,
            subtree: true,
        });
    }

    function cleanupRuntime() {
        clearTimeout(runtime.syncTimer);
        clearTimeout(runtime.initRetryTimer);

        if (runtime.observer) {
            runtime.observer.disconnect();
            runtime.observer = null;
        }

        if (runtime.routeHooked) {
            window.removeEventListener('popstate', handleRouteChange);
            window.removeEventListener('hashchange', handleRouteChange);
            if (runtime.historyOriginalPushState) {
                history.pushState = runtime.historyOriginalPushState;
            }
            if (runtime.historyOriginalReplaceState) {
                history.replaceState = runtime.historyOriginalReplaceState;
            }
            runtime.routeHooked = false;
        }
    }

    function bindCleanupLifecycle() {
        if (runtime.cleanupBound) return;
        window.addEventListener('beforeunload', cleanupRuntime, { once: true });
        window.addEventListener('unload', cleanupRuntime, { once: true });
        runtime.cleanupBound = true;
    }

    function initializeController() {
        if (runtime.initialized) {
            runUiSyncWithRetry(0);
            return;
        }

        runtime.initialized = true;
        hookRouteChanges();
        attachDomObserver();
        bindCleanupLifecycle();
        runUiSyncWithRetry(0);
    }

    // =========================================================
    // 2. UI 构建函数 (双按钮)
    // =========================================================

    function createFloatingUI() {
        if (!document.body) return;

        let container = document.getElementById(UI_CONTAINER_ID);
        if (!container) {
            container = document.createElement('div');
            container.id = UI_CONTAINER_ID;
            document.body.appendChild(container);
        }

        container.style.cssText = `
            position: fixed; bottom: 50px; right: 50px; z-index: ${getMaxZIndex(9999) + 20};
            display: flex; flex-direction: column; gap: 10px;
        `;

        container.innerHTML = '';

        const btnStyle = `
            padding: 10px 15px; color: white; border: none; border-radius: 5px;
            cursor: pointer; box-shadow: 0 4px 12px rgba(0,0,0,0.15); font-size: 14px;
            text-align: center; transition: all 0.2s ease;
        `;

        const transBtn = document.createElement('button');
        transBtn.innerText = "生成/编辑英文报告";
        transBtn.style.cssText = btnStyle + "background: #007bff;";
        transBtn.onmouseover = () => transBtn.style.background = "#0056b3";
        transBtn.onmouseout = () => transBtn.style.background = "#007bff";
        transBtn.onclick = openModal;

        const printBtn = document.createElement('button');
        printBtn.innerText = "打印当前报告 (Print)";
        printBtn.style.cssText = btnStyle + "background: #17a2b8;";
        printBtn.onmouseover = () => printBtn.style.background = "#117a8b";
        printBtn.onmouseout = () => printBtn.style.background = "#17a2b8";
        printBtn.onclick = customPrintReport;

        container.appendChild(transBtn);
        container.appendChild(printBtn);

        runtime.uiMounted = true;
    }

    // =========================================================
    // 3. 核心功能：独立打印引擎 
    // =========================================================

    function customPrintReport() {
        if (runtime.isPrinting) return;
        runtime.isPrinting = true;

        const resultTable = document.getElementById("resultTable") || findReportContainer();
        if (!resultTable) {
            runtime.isPrinting = false;
            alert("错误：未找到报告内容区域 (ID: resultTable)，无法打印。");
            return;
        }

        try {
            let str = '<!DOCTYPE html><html><head>';
            str += '<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />';
            str += '<title>' + document.title + '</title>';
            str += '<link rel="shortcut icon" href="https://t1.chei.com.cn/chsi/favicon.ico" type="image/x-icon" />';
            str += '<link href="https://t1.chei.com.cn/chsi/css/report/zxyz_bg.css" rel="stylesheet">';
            str += '<link href="https://t4.chei.com.cn/chsi/css/report/dy_report.css" rel="stylesheet" />';
            str += '</head>';
            str += '<body onload="window.print()">' + resultTable.innerHTML + '</body></html>';

            const w = window.open("", "_blank");
            if (w) {
                w.document.write(str);
                w.document.close();
            } else {
                alert("打印窗口被拦截，请允许弹出窗口。");
            }
        } catch (error) {
            alert("打印失败：报告内容结构异常，请刷新页面后重试。");
        } finally {
            setTimeout(() => {
                runtime.isPrinting = false;
            }, 400);
        }
    }

    // =========================================================
    // 4. 编辑模态框逻辑 
    // =========================================================

    function createModal(dataList) {
        const oldModal = document.getElementById('chsi-trans-modal');
        if (oldModal) oldModal.remove();

        const cache = loadCache(); 

        const overlay = document.createElement('div');
        overlay.id = 'chsi-trans-modal';
        overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0,0,0,0.3); z-index: 10000;
            backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
            display: flex; justify-content: center; align-items: center;
            transition: opacity 0.3s ease;
        `;

        const content = document.createElement('div');
        // 缩小了 padding 以适应更小的屏幕
        content.style.cssText = `
            background: rgba(255, 255, 255, 0.95); width: 750px; max-height: 90vh;
            border-radius: 10px; padding: 16px 20px; overflow-y: auto;
            display: flex; flex-direction: column; box-shadow: 0 20px 40px rgba(0,0,0,0.2);
            border: 1px solid rgba(255,255,255,0.5);
        `;

        const header = document.createElement('h3');
        header.innerHTML = "编辑英文报告内容 <span style='font-size:12px; color:#666; font-weight:normal;'>(已自动读取上次保存的记录)</span>";
        // 减小了 header 的高度
        header.style.cssText = "margin-top: 0; margin-bottom: 12px; border-bottom: 1px solid #eee; padding-bottom: 8px; font-size: 16px; color: #333;";
        content.appendChild(header);

        const formContainer = document.createElement('div');
        dataList.forEach((item, index) => {
            const row = document.createElement('div');
            // 减小行间距
            row.style.cssText = "display: flex; align-items: center; margin-bottom: 8px;";

            // Label 输入框 (更紧凑的内边距和字体)
            const labelInput = document.createElement('input');
            labelInput.type = "text";
            labelInput.id = `trans-label-${index}`;
            labelInput.value = STATIC_LABELS[item.cnLabel] || item.cnLabel;
            labelInput.style.cssText = "width: 28%; padding: 5px 8px; border: 1px solid #ddd; border-radius: 4px; margin-right: 12px; text-align: right; background: #f8f9fa; color: #555; font-size: 13px;";

            // Value 输入框
            const valInput = document.createElement('input');
            valInput.type = "text";
            valInput.id = `trans-val-${index}`;
            
            let defaultVal = AUTO_TRANSLATE_VALUES[item.cnValue] || item.cnValue;
            if (/\d{4}年\d{1,2}月\d{1,2}日/.test(item.cnValue)) {
                defaultVal = convertDateToEn(item.cnValue);
            }
            if (cache[item.cnLabel]) {
                defaultVal = cache[item.cnLabel]; 
            }
            
            valInput.value = defaultVal;
            valInput.style.cssText = "flex: 1; padding: 5px 8px; border: 1px solid #ccc; border-radius: 4px; font-size: 13px; transition: border 0.2s;";
            valInput.onfocus = () => valInput.style.borderColor = "#007bff";
            valInput.onblur = () => valInput.style.borderColor = "#ccc";

            row.appendChild(labelInput);
            row.appendChild(valInput);
            formContainer.appendChild(row);
        });
        content.appendChild(formContainer);

        const btnGroup = document.createElement('div');
        // 减小按钮组的上边距
        btnGroup.style.marginTop = "12px";
        btnGroup.style.textAlign = "right";

        const cancelBtn = document.createElement('button');
        cancelBtn.innerText = "取消";
        cancelBtn.style.cssText = "margin-right: 12px; padding: 8px 16px; border: 1px solid #ddd; background: #fff; cursor: pointer; border-radius: 4px; font-size: 13px;";
        cancelBtn.onclick = () => overlay.remove();

        const applyBtn = document.createElement('button');
        applyBtn.innerText = "保存配置并生成";
        applyBtn.style.cssText = "padding: 8px 16px; background: #28a745; color: white; border: none; cursor: pointer; border-radius: 4px; font-size: 13px; font-weight: bold; box-shadow: 0 2px 4px rgba(40,167,69,0.2);";

        applyBtn.onclick = () => {
            const resultData = [];
            const newCache = {}; 
            
            dataList.forEach((item, index) => {
                const finalLabelVal = document.getElementById(`trans-label-${index}`).value;
                const finalValueVal = document.getElementById(`trans-val-${index}`).value;
                
                resultData.push({
                    originalKey: item.cnLabel,
                    isSpecial: item.isSpecial,
                    finalLabel: finalLabelVal,
                    finalValue: finalValueVal
                });
                
                newCache[item.cnLabel] = finalValueVal;
            });
            
            saveCache(newCache); 
            executeTransformation(resultData);
            overlay.remove();
        };

        btnGroup.appendChild(cancelBtn);
        btnGroup.appendChild(applyBtn);
        content.appendChild(btnGroup);
        overlay.appendChild(content);
        document.body.appendChild(overlay);
    }

    // =========================================================
    // 5. 页面提取与替换逻辑
    // =========================================================

    function extractPageData() {
        const list = [];
        const container = findReportContainer();
        
        if (container) {
            const titleNode = container.querySelector('h4');
            if (titleNode) {
                list.push({ cnLabel: '报告标题', cnValue: titleNode.innerText.trim(), isSpecial: 'title' });
            }

            const updateTimeNode = container.querySelector('.update-time');
            if (updateTimeNode) {
                let text = updateTimeNode.innerText.trim();
                let dateValue = text.replace(/更新日期：|更新日期:/g, '').trim();
                list.push({ cnLabel: '更新日期', cnValue: dateValue, isSpecial: 'updateTime' });
            }
        }

        const items = document.querySelectorAll(REPORT_ITEM_SELECTOR);
        items.forEach(item => {
            const labelNode = item.querySelector('.label');
            const valueNode = item.querySelector('.value');
            if (labelNode && valueNode) {
                let key = labelNode.innerText.replace(/：|\s/g, '');
                let val = valueNode.innerText.trim();
                list.push({ cnLabel: key, cnValue: val });
            }
        });
        return list;
    }

    function openModalWithRetry(remainingAttempts) {
        const data = extractPageData();
        if (data.length > 0) {
            runtime.isOpeningModal = false;
            createModal(data);
            return;
        }

        if (remainingAttempts <= 0) {
            runtime.isOpeningModal = false;
            alert("未检测到报告内容，请稍后重试或刷新页面。");
            return;
        }

        setTimeout(() => openModalWithRetry(remainingAttempts - 1), 350);
    }

    function openModal() {
        if (runtime.isOpeningModal) return;
        runtime.isOpeningModal = true;

        if (!hasReportDataReady()) {
            runtime.isOpeningModal = false;
            alert("报告内容尚未加载完成，请稍后重试。");
            return;
        }

        openModalWithRetry(2);
    }

    function executeTransformation(userConfigList) {
        if (runtime.isTransforming) return;
        const container = findReportContainer();
        if (!container) return;

        runtime.isTransforming = true;

        try {
            const titleConfig = userConfigList.find(u => u.isSpecial === 'title');
            if (titleConfig) {
                const titleNode = container.querySelector('h4');
                if (titleNode) {
                    titleNode.innerText = titleConfig.finalValue;
                    titleNode.style.fontSize = STYLE_CONFIG.titleSize;
                }
            }

            const updateConfig = userConfigList.find(u => u.isSpecial === 'updateTime');
            if (updateConfig) {
                const updateTimeNode = container.querySelector('.update-time');
                if (updateTimeNode) {
                    updateTimeNode.innerText = `${updateConfig.finalLabel}: ${updateConfig.finalValue}`;
                }
            }

            const items = container.querySelectorAll('.report-info-item');
            items.forEach(item => {
                item.style.display = 'flex';
                item.style.alignItems = 'baseline';
                item.style.width = '100%';
                item.style.justifyContent = 'flex-start';

                const labelNode = item.querySelector('.label');
                const valueNode = item.querySelector('.value');

                if (labelNode && valueNode) {
                    let cnKey = labelNode.innerText.replace(/：|\s/g, '');
                    const config = userConfigList.find(u => u.originalKey === cnKey && !u.isSpecial);

                    labelNode.style.width = STYLE_CONFIG.labelWidth;
                    labelNode.style.textAlign = 'left';
                    labelNode.style.whiteSpace = 'nowrap';
                    labelNode.style.marginRight = '5px';
                    labelNode.style.flexShrink = '0';

                    if (config && config.finalLabel) {
                        labelNode.innerText = config.finalLabel;
                        const lowerLabel = config.finalLabel.toLowerCase();
                        if (lowerLabel.includes("graduation date") || lowerLabel.includes("length of schooling")) {
                            labelNode.style.letterSpacing = "-0.5px";
                            labelNode.style.fontSize = "13px";
                        }
                    }

                    valueNode.style.textAlign = 'left';
                    valueNode.style.flexGrow = '1';
                    valueNode.style.whiteSpace = 'nowrap';

                    if (config && config.finalValue) {
                        valueNode.innerText = config.finalValue;
                    }
                }
            });

            const rightCodeBlock = container.querySelector('.zxyz-res-code .right');
            if (rightCodeBlock) {
                const codeSpan = rightCodeBlock.querySelector('.yzm');
                const vCode = codeSpan ? codeSpan.innerText.trim() : "";
                rightCodeBlock.innerHTML = `
                <div class="r_top">
                    <span class="text">Online Verification Code</span>
                    <span class="yzm">${vCode}</span>
                </div>
                <span class="xh">①</span>Verification URL: https://www.chsi.com.cn/xlcx/bgcx.jsp<br>
                <span class="xh">②</span>Scan the QR Code with CHSI App to verify
            `;
                rightCodeBlock.style.textAlign = "left";
            }

            const tipTitle = container.querySelector('.zxyz-res-tip-title');
            const tipContent = container.querySelector('.zxyz-res-tip-content');
            if (tipTitle) tipTitle.innerText = "Notes:";
            if (tipContent) {
                tipContent.innerHTML = BOTTOM_NOTES;
                tipContent.style.textAlign = "left";
            }

            const langSwitch = document.querySelector('.chooseLan');
            if (langSwitch) langSwitch.style.display = 'none';

            setTimeout(() => {
                alert("英文报告配置已保存并生成！点击浮窗的【打印当前报告】按钮即可打印。");
            }, 100);
        } finally {
            runtime.isTransforming = false;
        }
    }

    // =========================================================
    // 6. 初始化
    // =========================================================
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initializeController, { once: true });
    } else {
        initializeController();
    }

    if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => initializeController(), { timeout: 1000 });
    } else {
        setTimeout(() => initializeController(), 250);
    }

})();