// Shared body layout for index.html and index_electron.html
// This file contains the common HTML structure used by both entry points.
// Edit this file to update the layout for both Electron and Web versions.

export const sharedBodyHTML = `
    <div id="full-body">
      <div id = "top-header">
        <div id="global-settings-left">
          <div class="settings-save">
            <button id="settings-save-toggle" title="Save Settings">
              <img id="settings-save-icon" src="scripts/svg/save.svg" alt="settings-save" fill="currentColor">
            </button>
          </div>
          <div class="settings-select"></div>
          <div class="settings-delete">
            <button id="settings-delete-toggle" title="Delete Settings">
              <img id="settings-delete-icon" src="scripts/svg/delete.svg" alt="settings-delete" fill="currentColor">
            </button>
          </div>
          <div class="global-settings-ui-layout">
            <button id="ui-layout-independent-toggle" title="Independent UI layout">
              <img id="ui-layout-independent-icon" src="scripts/svg/layout.svg" alt="ui-layout" fill="currentColor">
            </button>
          </div>
        </div>

        <div id="global-settings-middle">
          <div class="model-refresh">
            <button id="model-refresh-toggle" title="Reload Model">
              <img id="model-refresh-icon" src="scripts/svg/reload.svg" alt="model-refresh" fill="currentColor">
            </button>
          </div>
          <div class="model-select"></div>
          <div class="model-type"></div>
        </div>

        <div id="global-settings-right">
          <div class="global-refresh">
            <button id="global-refresh-toggle" title="Refresh Page">
              <img id="global-refresh-icon" src="scripts/svg/refresh.svg" alt="refresh" fill="currentColor">
            </button>
          </div>

          <div class="global-settings-language"> </div>

          <div class="global-settings-right-to-left">
            <button id="global-settings-swap-layout-toggle" title="Right to left" >
              <img id="global-settings-swap-layout-icon" src="scripts/svg/swap.svg" alt="Right to left" fill="currentColor">
            </button>
          </div>
          
          <div class="global-settings-themes">
            <button id="global-settings-theme-toggle" title="Toggle Theme">
              <img id="global-settings-theme-icon" src="scripts/svg/moon.svg" alt="Toggle Theme" fill="currentColor">
            </button>
          </div>
        </div>        
      </div>

      <div id="full-width">
        <div class="layout-character-host" data-layout-id="character">
          <div class="dropdown-character"></div>
          <div class="dropdown-character-regional"></div>
        </div>
      </div>

      <div id="full-split-handle" class="layout-full-split" hidden></div>

      <div id="split">
        <div id="left">
          <div id="generate-settings-static-left" data-layout-id="generate-settings-static-left" data-layout-empty-drag="true">                                                
            <div class="generate-settings-slider generate-settings-size-row">
              <div class="generate-width"></div>
              <div class="generate-aspect-lock"></div>
              <div class="generate-height"></div>
              <div class="generate-cfg"></div>
              <div class="generate-step"></div>
            </div>
            <div class="generate-settings-slider generate-settings-check-row">
              <div class="generate-tag-assist"></div>
              <div class="generate-refiner-dummy"></div>
              <div class="generate-hires-fix-dummy"></div>
              <div class="generate-landscape"></div>
            </div>            
          </div>

          <div class="gallery-main-container" data-layout-id="gallery-main">
            <div class="gallery-main-header">
              <div class="regional-condition-trigger"></div>
              <div class="gallery-main-latest"></div>              
              <div class="gallery-grid-size"></div>
              <div class="queue-autostart-generate-dummy"></div>
              <div class="gallery-main-header-span">
                <span id="gallery-main-span"></span>
                <img id="gallery-main-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="gallery-main-main"></div>
          </div>

          <div class="system-settings-container" data-layout-id="system-settings">
            <div class="system-settings-header">
              <div class="hires-fix-resolution">
                <span></span>
              </div>
              <div></div>
              <div class="system-settings-header-span">                
                <span id="system-settings-span">🛠</span>
                <img id="system-settings-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="system-settings-main">
              <div class="system-settings-main-1">
                <div class="system-settings-api-interface"></div>
                <div class="system-settings-api-refresh-rate"></div>                                
                <div class="system-settings-api-address"></div>
                <div class="system-settings-api-subfolder"></div>
                <div class="system-settings-api-webui-auth"></div>
                <div class="system-settings-api-webui-auth-enable"></div>
              </div>
              <div class="system-settings-main-3">
                <div class="system-settings-busy-retry-seconds"></div>
                <div class="system-settings-busy-retry-counts"></div>
              </div>
              <div class="system-settings-prompt-tag-styles"></div>
              <div class="system-settings-main-saac">
                <div class="system-settings-saac-enable"></div>
                <div class="system-settings-saac-addr"></div>
                <div class="system-settings-saac-port"></div>
              </div>
              <div class="system-settings-saac-readonly-row">
                <div class="system-settings-saac-readonly"></div>
              </div>
              <div class="system-settings-main-3">
                <div class="system-settings-labeled">
                  <div class="system-settings-labeled-hint" data-settings-hint="backend_log"></div>
                  <div class="system-settings-backend-log"></div>
                </div>
                <div class="system-settings-labeled">
                  <div class="system-settings-labeled-hint" data-settings-hint="backend_log_copy"></div>
                  <div class="system-settings-backend-log-copy"></div>
                </div>
              </div>
              <div class="system-settings-hotkeys">
                <div class="system-settings-labeled">
                  <div class="system-settings-labeled-hint" data-settings-hint="hotkey_favorite_add"></div>
                  <div class="system-settings-hotkey-actions">
                    <div class="system-settings-hotkey-add-current system-settings-hotkey-value"></div>
                    <div class="system-settings-hotkey-add-change"></div>
                    <div class="system-settings-hotkey-add-default"></div>
                  </div>
                </div>
                <div class="system-settings-labeled">
                  <div class="system-settings-labeled-hint" data-settings-hint="hotkey_favorite_del"></div>
                  <div class="system-settings-hotkey-actions">
                    <div class="system-settings-hotkey-del-current system-settings-hotkey-value"></div>
                    <div class="system-settings-hotkey-del-change"></div>
                    <div class="system-settings-hotkey-del-default"></div>
                  </div>
                </div>
                <div class="system-settings-labeled-hint" data-settings-hint="hotkey_favorite_search"></div>
              </div>
              <div class="system-settings-main-2">
                <div></div>
                <div class="system-settings-api-fliter"></div>
                <div class="system-settings-api-fliter-list"></div>
                <div class="system-settings-api-fliter-diffusion-list"></div>
                <div></div>
                <div class="system-settings-api-comfyui"></div>                
                <div class="system-settings-api-webui"></div>
                <div></div>
                <div class="system-settings-api-embed_character_name"></div>
                <div class="system-settings-api-comfyui-image-save-path"></div>              
                <div class="system-settings-api-webui-image-save-path"></div>                
                <div></div>
              </div>
            </div>
          </div>

          <div class="highres-fix-container" data-layout-id="highres-fix">
            <div class="highres-fix-header">
              <div class="generate-hires-fix"></div>
              <div></div>
              <div class="highres-fix-header-span">
                <span id="highres-fix-span">Hires Fix</span>
                <img id="highres-fix-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="highres-fix-main">
              <div class="hires-fix-resolution">
                <span></span>
              </div>
              <div class="highres-fix-settings-1">
                <div class="hires-fix-model"></div>
                <div class="hires-fix-scale"></div>
              </div>
              <div class="highres-fix-settings-2">
                <div class="hires-fix-color-transfer"></div>
                <div class="hires-fix-denoise"></div>
                <div class="hires-fix-random-seed"></div>
                <div class="hires-fix-steps"></div>
              </div>
            </div>
          </div>

          <div class="refiner-container" data-layout-id="refiner">
            <div class="refiner-header">
              <div class="generate-refiner"></div>
              <div></div>
              <div class="refiner-header-span">
                <span id="refiner-span">Refiner</span>
                <img id="refiner-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="refiner-main">
              <div class="refiner-settings-1">
                <div class="refiner-model"></div>
                <div class="refiner-vpred"></div>
                <div class="refiner-addnoise"></div>
                <div class="refiner-ratio"></div>
              </div>
            </div>
          </div>

          <div class="regional-condition-container" data-layout-id="regional-condition">
            <div class="regional-condition-header">
              <div class="regional-condition-trigger-dummy"></div>
              <div></div>
              <div class="regional-condition-header-span">
                <span id="regional-condition-span">Regional</span>
                <img id="regional-condition-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="regional-condition-main">
              <div class="regional-condition-settings-1">
                <div></div>
                <div class="regional-condition-swap"></div>
                <div class="regional-condition-image-ratio"></div>
                <div class="regional-condition-overlap-ratio"></div>
                <div class="regional-condition-strength-left"></div>
                <div class="regional-condition-strength-right"></div>
                <div class="regional-condition-option-left"></div>
                <div class="regional-condition-option-right"></div>                
              </div>
            </div>
          </div>

          <div class="bounding-container" data-layout-id="bounding">
            <div class="bounding-header">
              <div class="bounding-enable"></div>
              <div></div>
              <div class="bounding-header-span">
                <span id="bounding-span">Bounding</span>
                <img id="bounding-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="bounding-main">
              <div class="bounding-toolbar">
                <span id="bounding-count">0/128</span>
                <span id="bounding-size"></span>
                <div class="bounding-mode">
                  <button type="button" id="bounding-lock"></button>
                  <button type="button" id="bounding-mode-object">object</button>
                  <button type="button" id="bounding-mode-text">text</button>
                </div>
              </div>
              <div class="bounding-options">
                <div class="bounding-grid-snap"></div>
                <div class="bounding-grid-size"></div>
                <div class="bounding-actions">
                  <button type="button" id="bounding-add"></button>
                  <button type="button" id="bounding-clear"></button>
                </div>
              </div>
              <div class="bounding-plate">
                <button type="button" id="bounding-plate"></button>
                <div class="bounding-plate-opacity"></div>
              </div>
              <div class="bounding-colors">
                <div id="bounding-swatches"></div>
                <input type="color" id="bounding-color" value="#3498db">
              </div>
              <div class="bounding-stage">
                <canvas id="bounding-canvas"></canvas>
                <textarea id="bounding-editor" class="bounding-editor" hidden></textarea>
              </div>
              <div id="bounding-hint" class="bounding-hint"></div>
              <div class="bounding-preview">
                <span id="bounding-preview-label"></span>
                <textarea id="bounding-preview" spellcheck="false" readonly></textarea>
              </div>
            </div>
          </div>

          <div class="image-infobox-container" data-layout-id="image-infobox">
            <div class="image-infobox-header">
              <span id="image-infobox-span">Info</span>
              <img id="image-infobox-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
            </div>
            <div class="image-infobox-main"></div>
          </div>                    
        </div>

        <div id="right">
          <div id="generate-settings-static-right" data-layout-id="generate-settings-static-right" data-layout-empty-drag="true">            
            <div id="generate-buttons-container" >
              <div id="generate-buttons-1">
                <div class="generate-button-single"></div>
                <div class="generate-button-batch"></div>
                <div class="generate-button-slot-3">
                  <div class="generate-button-hires"></div>
                  <div class="generate-button-skip-current"></div>
                </div>
              </div>
            </div>
            <div id="generate-settings-static">
              <div class="generate-random-seed"></div>
              <div class="generate-sampler"></div>
              <div class="generate-scheduler"></div>
              <div class="generate-batch"></div>              
            </div>
          </div>

          <div class="gallery-thumb-container" data-layout-id="gallery-thumb">
            <div class="gallery-thumb-header">
              <div></div>
              <div></div>
              <div></div>
              <div></div>
              <div class="gallery-thumb-header-span">
                <span id="gallery-thumb-span"></span>
                <img id="gallery-thumb-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="gallery-thumb-main"></div>
          </div>

          <div class="add-lora-container" data-layout-id="add-lora">
            <div class="add-lora-header">
              <div></div>
              <div></div>
              <div class="add-lora-span">
                <span id="add-lora-span">LoRA</span>
                <img id="add-lora-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="add-lora-main"></div>
          </div>

          <div class="model-settings-container" data-layout-id="model-settings">
            <div class="model-settings-header">
              <div class="thumb-select"></div>
              <div></div>
              <div></div>
              <div class="model-settings-span">
                <span id="model-settings-span">Model</span>
                <img id="model-settings-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="model-settings-main">
              <div class="system-settings-main-1">
                <div><p>Diffusion: Moss/Anima/Z Image/Qwen Image/Flux</p></div>
                <div class="diffusion-model-weight-dtype"></div>
              </div>
              <div class="system-settings-main-3 forge-fp16-switches" hidden>
                <div class="forge-compute-fp16"></div>
                <div class="forge-sage-fp16-cast"></div>
              </div>
              <div class="system-settings-main-2 forge-override-vae-row">
                <div class="forge-override-vae"></div>
                <div class="forge-override-vae-mode" hidden></div>
              </div>
              <div class="system-settings-main-2">                
                <div class="vae-unet"></div>
                <div class="text-encoder"></div>
              </div>
              <div class="system-settings-main-1">
                <div></div>
                <div class="text-encoder-type"></div>
                <div></div>
                <div class="text-encoder-device"></div>
                <div class="skip-layer-fields">
                  <div><p>Moss Image: Uncond skip (empty = off)</p></div>
                  <div></div>
                  <div class="skip-double-layers"></div>
                  <div class="skip-single-layers"></div>
                  <div class="skip-start-percent"></div>
                  <div class="skip-end-percent"></div>
                </div>
                <div><p>Checkpoint: SDXL/Noob/IL/Pony/SD15</p></div>
                <div class="vae-override"></div>
              </div>              
              <div class="system-settings-main-2">
                <div class="vae-sdxl"></div>
                <div class="model-vpred"></div>
              </div>
            </div>
          </div>
          
          <div class="ai-prompt-container" data-layout-id="ai-prompt">
            <div class="ai-prompt-header">
              <div></div>
              <div class="ai-prompt-header-span">
                <span id="ai-prompt-span">AI Prompt</span>
                <img id="ai-prompt-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="ai-prompt-main">
              <div class="ai-prompt-template-bar">
                <button id="ai-prompt-add-toggle" type="button" title="Save">
                  <img id="ai-prompt-add-icon" src="scripts/svg/save.svg" alt="">
                </button>
                <div class="ai-prompt-template"></div>
                <button id="ai-prompt-delete-toggle" type="button" title="Delete">
                  <img id="ai-prompt-delete-icon" src="scripts/svg/delete.svg" alt="">
                </button>
              </div>
              <details class="ai-prompt-fold">
                <summary id="ai-prompt-model-span">Model settings</summary>
                <div class="ai-prompt-model"></div>
                <div class="ai-prompt-timeout"></div>
                <div class="ai-prompt-temperature"></div>
                <div class="ai-prompt-tokens"></div>
              </details>
              <details class="ai-prompt-fold">
                <summary id="ai-prompt-system-span">System prompt</summary>
                <div class="ai-prompt-system"></div>
              </details>
              <div class="ai-prompt-source"></div>
              <div class="ai-prompt-character"></div>
              <div class="ai-prompt-brief"></div>
              <div class="ai-prompt-run"></div>
              <div class="ai-prompt-result"></div>
            <div class="ai-prompt-apply-target"></div>
            <div class="ai-prompt-action-row">
              <div class="ai-prompt-overwrite"></div>
              <div class="ai-prompt-append"></div>
            </div>
            <details class="ai-prompt-backend">
              <summary id="ai-prompt-backend-span">Backend</summary>
              <p class="ai-prompt-note" id="ai-prompt-backend-note">Shared by every template.</p>
              <div class="ai-prompt-interface"></div>
              <div class="ai-prompt-remote-address"></div>
              <div class="ai-prompt-remote-key"></div>
              <div class="ai-prompt-local-address"></div>
              <div class="ai-prompt-inherit"></div>
              <div class="ai-prompt-backend-actions">
                <div class="ai-prompt-restore"></div>
              </div>
            </details>
            </div>
          </div>

          <div id="prompt-text-container" data-layout-id="prompt-text" data-layout-empty-drag="true">
            <div id="prompt-textbox-settings">
              <div class="prompt-textbox-autoresize"></div>
              <div class="prompt-textbox-alias-convert"></div>
              <div class="prompt-textbox-fontsize"></div>
              <div class="prompt-textbox-full-preview"></div>
            </div>
            <div class="prompt-common">common</div>
            <div class="prompt-view-tags"></div>
            <div class="prompt-positive">positive</div>
            <div class="prompt-positive-right">positive-right</div>
            <div class="prompt-negative">negative</div>
            <div class="prompt-exclude">exclude</div>
          </div>

          <div class="jsonlist-container" data-layout-id="jsonlist">
            <div class="jsonlist-header">              
              <div class="generate-wildcard-random"></div>
              <div></div>
              <div class="jsonlist-header-span">
                <span id="jsonlist-span">JSON/CSV</span>
                <img id="jsonlist-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="jsonlist-main"></div>
          </div>

          <div class="controlnet-container" data-layout-id="controlnet">
            <div class="controlnet-header">
              <div class="generate-controlnet"></div>
              <div></div>
              <div class="controlnet-header-span">
                <span id="controlnet-span">ControlNet</span>
                <img id="controlnet-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="controlnet-main"></div>
          </div>

          <div class="adetailer-container" data-layout-id="adetailer">
            <div class="adetailer-header">
              <div class="generate-adetailer"></div>
              <div></div>
              <div class="adetailer-header-span">
                <span id="adetailer-span">ADetailer</span>
                <img id="adetailer-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>
            <div class="adetailer-main"></div>
          </div>

          <div class="queue-container" data-layout-id="queue">
            <div class="queue-header">
              <div class="queue-autostart-generate"></div>              
              <div class="queue-busy-retry"></div>
              <div class="queue-header-span">
                <span id="queue-span">Job List</span>
                <img id="queue-toggle" src="scripts/svg/mydropdown-arrow.svg" alt="><" fill="currentColor">
              </div>
            </div>                                    
            <div class="queue-main"></div>            
          </div>

        </div>
      </div>
    </div>`;
