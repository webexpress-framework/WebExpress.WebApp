// Validator Management Panel (Tree Structure)
webexpress.webui.DialogPanels.register("workflow-validator-management", {
    id: "workflow-validator-management-page",
    render: function(container, modal) {
        container.innerHTML = `
            <div class="border rounded p-2 mb-3 bg-light" id="list-container" style="min-height:150px; max-height:300px; overflow-y:auto;"></div>
            <div class="d-flex gap-2">
                <div class="flex-grow-1" id="item-select"></div>
                <button class="btn btn-sm btn-outline-secondary" id="add-btn" disabled type="button"><i class="${webexpress.webui.IconSet.resolve("plus")} me-2"></i>${this._t("transition.validations.add")}</button>
            </div>
        `;
    },
    onShow: function(modal) {
        const ctx = modal.context;
        modal.localData = JSON.parse(JSON.stringify(ctx.items || []));
        modal.availableTemplates = [];

        const listContainer = modal._element.querySelector("#list-container");
        const select = webexpress.webui.InputSelectionCtrl.create({
            className: "wx-selection-sm",
            label: this._t("transition.validations.add"),
            choices: [{ value: "", text: this._t("picker.loading") }],
            disabled: true
        });
        modal._element.querySelector("#item-select").replaceChildren(select);
        const addBtn = modal._element.querySelector("#add-btn");

        const renderList = () => {
            listContainer.innerHTML = "";
            
            if (modal.localData.length === 0) {
                listContainer.innerHTML = `<span class="text-muted small">${this._t("transition.validations.empty")}</span>`;
                return;
            }

            const renderNode = (parentEl, node, parentArr) => {
                const row = document.createElement("div");
                row.className = "d-flex align-items-center mb-1 ms-3";
                
                const iconClass = (node.type === "AND" || node.type === "OR") ? "wx-icon-light wx-icon-light-folder text-warning" : "wx-icon-light wx-icon-light-check-double text-secondary";
                row.innerHTML = `<i class="${iconClass} me-2"></i><span class="flex-grow-1 small"></span>`;
                row.lastChild.textContent = node.label;
                
                const del = document.createElement("span");
                del.className = "text-danger ms-2 fw-bold";
                del.style.cursor = "pointer";
                del.textContent = "x";
                del.title = webexpress.webui.I18N.translate("webexpress.webui:remove");
                del.onclick = () => {
                    const idx = parentArr.indexOf(node);
                    if (idx !== -1) {
                        parentArr.splice(idx, 1);
                    }
                    renderList();
                };
                
                row.appendChild(del);
                parentEl.appendChild(row);
                
                if (Array.isArray(node.children)) {
                    for (let i = 0; i < node.children.length; i++) {
                        renderNode(parentEl, node.children[i], node.children);
                    }
                }
            };
            
            for (let i = 0; i < modal.localData.length; i++) {
                renderNode(listContainer, modal.localData[i], modal.localData);
            }
        };
        
        const newAddBtn = addBtn.cloneNode(true);
        addBtn.parentNode.replaceChild(newAddBtn, addBtn);
        
        newAddBtn.onclick = () => {
            const selectedId = select.value;
            const tpl = modal.availableTemplates.find((t) => { 
                return t.id === selectedId; 
            });
            
            if (tpl !== undefined) {
                modal.localData.push({
                    id: "validator_" + Date.now(),
                    type: tpl.type || "condition",
                    label: tpl.label,
                    children: []
                });
                renderList();
            }
        };

        renderList();

        if (ctx.fetchUri !== "") {
            webexpress.webapp.ServiceRegistry.request(ctx.fetchUri)
                .then((res) => { 
                    return res.data;
                })
                .then((data) => {
                    modal.availableTemplates = Array.isArray(data.items) ? data.items : data;
                    select.disabled = false;
                    newAddBtn.disabled = false;
                    
                    if (modal.availableTemplates.length === 0) {
                        select.choices = [{ value: "", text: this._t("picker.empty") }];
                        newAddBtn.disabled = true;
                    } else {
                        select.choices = modal.availableTemplates.map((tpl) => ({ value: tpl.id, text: tpl.label }));
                    }
                }).catch((err) => {
                    console.error("failed to load validators:", err);
                    select.choices = [{ value: "", text: this._t("picker.error") }];
                });
        }

        const submitBtn = modal._element.querySelector(".submit-btn");
        if (submitBtn !== null && submitBtn.dataset.bound !== "true") {
            submitBtn.dataset.bound = "true";
            submitBtn.addEventListener("click", () => {
                if (this.validate(modal) === true) {
                    this.onSubmit(modal);
                }
            });
        }
    },
    _t: function(key) {
        return webexpress.webui.I18N.translate("webexpress.webui:workflow.editor." + key);
    },
    validate: function(modal) { 
        return true; 
    },
    onSubmit: function(modal) {
        modal.context.onSave(modal.localData);
        if (typeof modal.closeAndClean === "function") {
            modal.closeAndClean();
        }
    }
});