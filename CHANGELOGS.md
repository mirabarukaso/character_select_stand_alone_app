2026.12.14 v2.13.6      
Fix, Character search keywords flush out after list close       


2026.12.14 v2.13.5      
Add, HiRes Kandinsky ImageSR for ComfyUI (miraSubPack) and Forge Neo ([forge-kandinsky-imagesr-fp16](https://github.com/mirabarukaso/forge-kandinsky-imagesr-fp16)): Classic / ImageSR only / ImageSR + HiFix      
Add, Gallery `Hires Fix` split menu `ImageSR 2×` / `4×` direct upscale (does not change the HiRes panel)      
Change, WebUI Classic and ImageSR+HiFix use txt2img `enable_hr`; ImageSR-only / 2× / 4× use Forge img2img      
Change, Forge ImageSR is detected via `/sdapi/v1/extensions` like forge-turing-fp16      


2026.12.13 v2.13.4           
Add, Prompt `<lora:...>` tags (validated against LoRA list) work with slot priority; Image Saver metadata appends applied LoRA tags      
Change, ComfyUI LoRA now uses native `LoadLoraModel` / `LoadLoraTextEncoder` stacks instead of Mira `LoRAfromText`      
Change, `LoRA Slot` now set `CLIP Strength` to `default 0`        
Fix, Forge Neo `FP16 Compute` / `Sage Attention` now detect [forge-turing-fp16](https://github.com/mirabarukaso/forge-turing-fp16) via `/sdapi/v1/extensions` and send `forge_compute_fp16` / `forge_sage_fp16_cast` in `override_settings` (GET `/options` omits those keys)      


2026.12.06 v2.13.3      
Add, Drag image from `Gallery` to `Explorer/Finder` now supports generate timestamp and seed        
Add, `Character` / `View Tag` mirror in Gallery for quick editing, synced with Prompt        


2026.12.05 v2.13.2      
Add, Chip Prompt edit panel: Enable toggle               
Add, Character chips next to View Tags (max 4; regional each side max 2, at most one OC)      
Add, One `+ Tag` entry: Characters / View Tags; favorites-only switch; selected/max and slot-full hint on the same row      
Add, Right-click a View Tag or Character chip to open the matching `+ Tag` picker and replace it in place; closing without a selection keeps it unchanged      
Add, OC chip editor shows the full prompt, editable with tag autocomplete; applies to this slot only, not saved to the OC list      
Change, Hold a character chip star for 3 seconds to add/remove a favorite; the list star stays one click      
Change, Character catalog is sorted A–Z when loaded; OC list stays unsorted, the letter bar filters, and custom OC stays on top after a filter      
Change, Tag autocomplete categories use the color labels; English mode hides the zh-CN translation      
Change, OC character saved in settings      
Change, Update remote Danbooru/E621 tags to 2026-10-01        
Change, Update tags zh-CN translation         
Remove, Settings hotkeys that add/remove the current character favorite; those keys in old settings files are ignored      


2026.12.03 v2.13.1      
Add, Chip Prompt: pin tags from `Common` / `Positive` as colored chips (top/bottom dock, drag reorder, edit weight/text, `Shift+Enter` or `right-click` extract; generate joins chips + textarea)      
Add, View Tag edit panel: change tag, enable toggle, weight slider; fix empty-area layout drag / alignment      
Add, Shared Prompt Tag color settings        
Add, Alias to Tag auto convert trigger       
Bugs fix       



2026.12.02 v2.13.0      
Replace the four View dropdowns with a multi-select View Tag Bar (chips, search/category picker, per-tag weight, drag reorder)      
Add custom categories / catalog tags / colors in settings (`view_tags_user`); Random for every category; list aliases + chip hover translation #109       
Migrate legacy `view_*` selections into `view_tag_items`; custom catalog stored in `settings/view_tags/view_tags_user.json` (shared, auto-created, not per profile)      


2026.11.16 v2.12.3      
Add `Send Tags` in `Image Info` now supports Moss Image bounding JSON import to `Bounding`       
Bugs fix #107 #108       


2026.11.10 v2.12.2      
Add, ComfyUI Hires Fix Kandinsky ImageSR (miraSubPack): classic / ImageSR-only / ImageSR+i2i modes, path validation, Gallery split `ImageSR HiRes` menu (follows panel mode; AD menu unchanged)      
Add, WebUI/Forge Neo Hires Fix Kandinsky ImageSR (`forge-kandinsky-imagesr-fp16`): always-on script on txt2img HR, gallery img2img standalone / REST upscale+i2i, same HiRes panel settings      
Add, ComfyUI gallery `Hires Fix` as a one-shot i2i pass (uses the gallery image + current UI model; leaves toggle-on Hires during normal generate unchanged)      
Add, ComfyUI gallery `ADetailer` via the Hires split menu when AD is enabled and slots are active      
Change, gallery Hires / AD follow `FP16 Compute`, `Sage Attention`, and `Override VAE`      
Fix, Override VAE for FaceDetailer: insert MiraSubPack `VAESafePassthrough` on the AD VAE socket (Impact encodes/decodes in-process; graph VAE rewrites cannot see them)      
Fix, switching settings restores ControlNet / ADetailer enable switches (and refreshes the Hires AD menu)      
Docs, ComfyUI gallery Hires / AD and FaceDetailer Override VAE notes in README      


2026.11.09 v2.12.1      
Add, Gallery `A|B Compare` — pin two images (gallery or Image Info externals), slider wipe (left/right or top/bottom), same-spot toggle, shared pan/zoom, embedded or in-app fullscreen      
Add, gallery chrome `+A` / `+B` / `✕A|B`, dual Seed/Tags/Info, `<>` switches wipe vs toggle, toolbar `↔`/`↕` switches wipe axis; Hires Fix disabled in compare; new gens still enqueue without stealing the view      
Add, Image Info `Add A` / `Add B` for external compare (metadata seed/tags/info); exit compare releases externals; right-click set A/B; compare overlay skips copy/remove      
Add, release GPU tagger sessions (best-effort CPU cache) when closing Image Info or starting Generate / ControlNet      
Fix, Image Tagger GPU path on Windows via DirectML (`enableMemPattern` off, fixed free dims, session reuse + warmup in a persistent worker); GPU first with CPU fallback      
Fix, idle tagger promotes the selected model to GPU (single GPU slot); generating prefers CPU; CPU caches up to 3 recent ONNX models (~5 min idle expiry); unused GPU models release after ~2 min       
Docs, Gallery A|B Compare note in README Highlights; update Image Tagger ONNX / offload notes      


2026.11.08 v2.12.0      
Add, ComfyUI `Override VAE` (Model panel) for Turing/Pascal Flux2 VAEDecode crashes (Moss / Flux2 Klein); uses MiraSubPack encode/decode      
Change, prune unused hires/refiner dead-path nodes from ComfyUI workflows      
Docs, Turing FP16 / Override VAE notes in README and switch help text      


2026.11.08 v2.11.4      
Add, Image panel `Aspect Lock` between Width and Height       
Add, ratio/size previews in the picker; display follows `Landscape` while the same values are written to Width/Height      
Minor bugs fix      

2026.11.05 v2.11.3      
Add, `Bounding Box` `Add` inserts a default rectangle when empty canvas space is hard to hit      
Add, Prompt `full prompt preview` — hover the label for a colored final-prompt overlay; check to pin (session-only, resets when switching settings)      
Change, `Bounding Box` toolbar buttons follow the AI Prompt button look; options and plate rows keep steadier widths across languages      


2026.10.31 v2.11.2      
Bugfix, Image Info drop rejected JSON/CSV when Windows MIME was empty, Excel-typed, or the file was `.txt`      
Bugfix, JSON/CSV/TXT dropped on the Image Info overlay bottom half no longer cancels; data files go to the JSON/CSV list from either half      
Change, `.txt` line lists can be added to JSON/CSV the same way as paste      
Bugfix, JSON/CSV `___Random___` / `___Enumerate___` ignored the generate seed and re-rolled on Hires Fix; they now follow `wildcard random` (seed `%` length when off, full random when on)      
Bugfix, prompt `{ a | b }` braces used independent crypto picks for the API prompt and gallery colored prompt, so Image Info and gallery could disagree, and Hires Fix could diverge      
Bugfix, `{ a | b }` and `__wildcard__` now share one expand seed with the generate/Hires seed path, matching JSON/CSV Random behavior #106       


2026.10.30 v2.11.1      
Add, `FP16 Compute` and `Sage Attention` for Turing GPUs (RTX 20 series) on ComfyUI and Forge Neo. Newer cards can keep bf16 or fp8      
Add, ComfyUI sends the two switches through [ComfyUI_MiraSubPack](https://github.com/mirabarukaso/ComfyUI_MiraSubPack). Forge Neo sends `forge_compute_fp16` and `forge_sage_fp16_cast` through [forge-turing-fp16](https://github.com/mirabarukaso/forge-turing-fp16)      
Add, Forge Neo unloads resident UNet, text encoder, and VAE before the next txt2img when either switch turns off, or when the checkpoint or additional modules change      
Change, WebUI storage precision stays a separate list. Either Turing switch keeps it at `Automatic`      
Minor bugs fix      


2026.10.29 v2.11.0      
Add, `AI Prompt` panel. Generate inside the panel, then `Overwrite` or `Append` into `Common`, `Positive`, `Right positive`, or `Negative`. Image generation no longer calls the language model      
Add, templates `Tag scene`, `Natural scene`, and `Character natural`. Each template keeps its system prompt, model, timeout, temperature, max tokens, source, and character slot      
Add, `Source` chooses the text to send: `Brief`, `Common`, `Positive`, `Right positive`, `Negative`, `Character`, or `Full prompt`. Choosing a template sets its source and character slot      
Add, `Backend` is shared by every template: `None`, `Remote`, or `Local`. A remote base URL is called at `/chat/completions` unless it already ends with that path      
Add, `Generate` becomes `Cancel` after a short pause and stops the request      
Add, save a template by name. The same name updates it. A new name saves a copy. Deleting the last template restores the three original templates. `Restore defaults` puts those templates back and keeps custom ones      
Add, `Inherit settings`. When it is on, loading another settings file keeps the current AI interface, addresses, key, template, source, and brief, then turns the switch off. Save settings to store that configuration      
Change, removed `AI prompt generate test` and the old `Once` / `Every` / `Last` AI rule      
Bugfix, `Source` and `Write result to` titles follow the interface language      
Minor bugs fix      


2026.10.22 v2.10.2      
Add `Moss Image` now support `Forge Neo` v2.31 and above     
Add, Diffusion `Weight Dtype` options `PyTorch_FP16` and `Sage_FP16` for Turing GPUs (RTX 20 series). Checkpoint mode hides these two options      
Add, `Mini Preview` corner shows a waiting mark while generating before the preview image arrives, and a still mark on error or when `Enable Generate` is off with jobs queued      
Add, `Bounding Box` `Plate` loads the gallery image onto the canvas; click again to clear it       
Add, Image Info `To Bounding` sends the loaded image to the `Bounding Box` plate 
Add, `Bounding Box` `Opacity` for the plate, disabled until an image is loaded; box fills thin out with that slider so the image, regions, and text stay visible      
Add, `Bounding Box` `Lock`; a locked box can be selected and edited, but not moved or resized      
Bugfix, Forge Neo reads the current options before setting the model, keeps the existing `Additional Modules` list, and skips the update when nothing changed      
Change, `Bounding Box` `Clear` keeps locked boxes, and removes them only when they are the only boxes left      
Change, `Bounding Box` wraps long box text, and the description editor grows with the text      
Change, `Reload Model/Lora/Settings List` keeps `Model list`, `Diffusion VAE`, `SDXL VAE` and `CLIP Text Encoder`; a missing item falls back to the first entry      
Change, UI layout saves each panel's collapsed or expanded state and restores it when loading settings; older layouts keep the current state      
Minor bugs fix     


2026.10.18 v2.10.1      
Add, `Bounding Box` now supports `Keyboard Select`        


2026.10.17 v2.10.0      
Add `Moss Image` support      
Add `Bounding Box` for `Moss Image`       


2026.10.16 v2.9.7      
Change, Enable `SandBox`      
Bump dependency version      


2026.09.30 v2.9.6      
Add, configurable `Add/Remove favorite` hotkeys in `Settings`      
Add, hint in `Settings`: type `@` in character list to show `Favorite List`      
Add, `SAAC read-only` in `Settings` (default on). SAAC can generate, load settings, switch layout mode, and save only `saac_settings.json`; dragged layout and a new thumbList are not written      
Add, SAAC shows a read-only notice on first connect; host `SAAC read-only` stays with the live host when switching settings      
 

2026.09.28 v2.9.5      
Add, `Backend log` button in `Settings` to view main-process console in overlay     
Add, SAAC connected client count on the main window title     
Add, confirm before quit when SAAC clients are connected            
Add, `SAAC start/stop toggle`, `listen address` and `port` in `Settings`      
Add, `Random All/Fav` in character list       
Bugfix, `preview` and `result` stay on the SAA/SAAC instance that submitted the job      
Change, `SAAC listen address/port` can be modified when stopped, locked while running     
Change, `generate busy lock` is per backend IP address, different addresses can run in parallel     
Change, light and dark themes share one stylesheet, colors are in `theme.css`      
Change, `Button overlay` remembers minimized state in every UI layout except `Factory Layout`      
Update, `saa-agent` to `1.2.0`       


2026.09.16 v2.9.4       
Add, `Hires Fix` button, one-click from selected Gallery image seed     
Add, `Hires` mark on Queue job after `Seed` when `Hires Fix` is `Enabled`      
Change, merged `Batch` buttons into a split control      
Change, merged `Cancel` buttons into a split control, keep Generate row height      
Change, idle third slot is `Hires Fix`, when generating third slot is `Cancel current`             
Minor bugs fix     


2026.09.14 v2.9.3       
Add, `Landscape` on `Image tab header`     
Add, `View select button` on `Prompt tab` in `Tab mode`       
Change, modernized `Slider`      
Change, improved prompt `Auto height`            
Bugfix, revert `Regional Condition SDXL`             


2026.09.13 v2.9.2       
Add, `Enable/Disable` in `Tab header`          
Add, `Outline` for `Hires Fix` image in `Gallery`        
Minor bugs fix     


2026.09.10 v2.9.1       
Add, `Tabs` and `Height Drag`       
Add, buttons on `Gallery` now follow `Right to Left` rules         
Add, UI auto zoom for some 1080p or lower resolution display         
Minor bugs fix     


2026.09.09 v2.9.0     
Add, `UI Layout` drag the `Collapse Arrow` or `Empty area` to modify UI layout     
Add, `Info` button for current image in gallery       
Add, minimized preview image in `Gallery` when `Generate overlay` is minimized or `Preview in Gallery` is enabled (by default from 2.9.0)       
Add experimental (SAA/SAAC), `Auto Retry` in `Settings` when ComfyUI/Forge Neo `is busy`, generate will perform auto retry             
Change, refined gallery with new `Grid Mode` and `Full Width Mode`       
Change, auto hide `AI Prompt` when `AI rule` is `None`          
Change, modernized `Check box` and `Radio button`      
Change, move `Cancel buttons` above `Generate buttons`      
Update `Sampler` and `Scheduler` to ComfyUI 0.34.0 and Forge Neo 2.29        
Minor bugs fix          


2026.08.14 v2.8.9     
Bugfix, CFG parsed with INT  #103         


2026.07.30 v2.8.8      
Add `Favorites List Mark ✨` and `Special color` for `Character List` #99             
Bugfix

2026.07.29 v2.8.7               
Add `Hires Calculate`         
Bugfix       


2026.07.28 v2.8.6               
Add `ADetailer` now supports `Diffusion` models           
Bugfix, `Diffusion VAE` mismach when switch settings with difference backend        


2026.07.27 v2.8.5               
Add `Regional Condition` now supports `Diffusion` models           
Bugfix, `Image Save Path Prefix` not restore to default value for `Forge Neo` when`Embedding` is `un-checked` #101       
Change, Switch to `ADetailer Neo` and `SD Forge Attention Couple` for `Forge Neo`        
Change, Remove `A1111` from support list due to a lack of maintenance over a long period        


2026.07.26 v2.8.4       
Change `Image Save Path Prefix` now supports `Random` #101          


2026.07.26 v2.8.3     
Add `Replace tags` in `Prompt & Tagger Ban List`          
Add `Drag to resize` for `Prompt textbox`          
Add `Font size` for `Prompt textbox`          
Add `Remove Current Image` in `Right Click Menu`         
Add `Copy Image` for `Thumb Preview`          
Add `Image Save Path Prefix` in `Settings` #101           
Bugs fix        
Change, prompts now almost AS IS, will not trim        
Change, simplify the SAAC code       
Change, UI Finetuning       


2026.07.22 v2.8.2               
Add more options `Replace`, `Overwrite` and `Merge` for `Favorites List` #99       


2026.07.22 v2.8.1               
Add `aDetailer` settings now saved into settings file #98        
Add `Favorites List` #99       


2026.07.16 v2.8.0             
Add `waiANIMA_v10Base10` and `waiNSFWIllustrious_v120` thumbList select, need download from HF         
Add `Diffuson model` filters          
Add `Delete Settings` button to delete selected settings file from SAA       
Add `SAAC` settings in setup wizard at first run       
Add version indicator and link for ComfyUI custom nodes in `README` #95       
Add `SAAC indicator` on app title          
Add Python Tool `SAA Character Comparison`          
Bugsfix, #96        
Change, `SAAC` service `Disable` by default settings, modify your `settings.json` set `ws_service` to `false` to disable SAAC            
Remove 68 duplicate/mismach characters from `waiIllustriousSDXL_v160` thumbList        


2026.07.15 v2.7.4             
Add check port availability before creating the SAAC service       
Bugfix, `EXTRA_MODELS` is not reading subfolder        


2026.07.15 v2.7.3          
Add `vae` for `EXTRA_MODELS`               


2026.06.29 v2.7.2     
Add `krea2` support for Diffusion CLIP       


2026.06.25 v2.7.1
Clarify `ComfyUI model folder` #89      
Fix date(year) in CHANGELOGS      
Bump dependencies version        


2026.05.20 v2.7.0     
Add `Hires fix` now support `Diffusion` models (verified with Anima 1024x1360x1.6)       


20256.04.15 v2.6.5     
Add `Diffusion` support for `SAA Thumb Generator`     
Add `Artist Search` for `Anima`, use `@` symbol to active it       


2026.04.05 v2.6.4        
Add `Vpred ZSNR support` for `ComfyUI`        


2026.03.27 v2.6.3        
Add `SAA Thumb Generator`        


2026.02.28 v2.6.2       
Add `Empty Info` when AI prompt returns empty #71      
Bugfix, `A1111/Forge` trigger will only check once in first generate #71       


2026.02.21 v2.6.1       
Add `Pre-bake` for `MiraITU Reference Mode`          
Change set `ComfyUI` backend timeout to 15s(normal 5s) for `Diffusion Model`         
Change put `Generate Button` to background when checking `Info overlay` or `MiraITU`      


2026.02.21 v2.6.0       
Add `MiraITU` now supports `Diffusion Models`       
Add `Save/Load Settings` for `MiraITU`         
Fix `ComfyUI VAE not in list error` when not override VAE              
 

2026.02.15 v2.5.2       
Fine-tuned UI details      
Change `Pause folow-up` to `Cancel follow-up`, if you need a `Pause` simply uncheck `Enable Generate`.          
Change the name of both `VAE model` lists for easier identification.          
Bugs fix       


2026.02.15 v2.5.1       
Add `Diffusion Models` support for Forge      
Add `GGUF` support for ComfyUI and Forge        
Change `Sampling Method` and `Schedule Type` for `WebUI` update to latest `Forge Neo`     
Change move `Checkpoint/Diffusion` select to top bar      
Fix `WebUI` Http 500 when disable `SDXL VAE Override`          


2026.02.14 v2.5.0
Add `UNET (Diffusion Models)` for ComfyUI, supports `Anima`, `Z Image`, `Qwen Image`, `Flux` and others(need test and verify)        
Add `VAE override` for SDXL          
Rearrange the UI interface       
Bugs fix       


2026.02.11 v2.4.0
Add `SAA Agent`, a Python based CLI tool for local AI Agent       
[Read more](https://github.com/mirabarukaso/character_select_stand_alone_app/blob/main/scripts/python/saa-agent/README_HUMAN.md)       

2026.01.21 v2.3.0        
Add `data/custom_path.yaml` to fully customize folder path         

2026.01.09 v2.2.0           
Add `SAA Tagger` for `MiraITU` tagging image clips by SAA                
Add retire for `Copy Image` when copy `MiraITU` image may failed          
Add `Show AI Prompt` checkbox for AI prompt preview          
Change `MiraITU` default tile size to 2048         
Change the `A1111 Regional`, `ControlNet` and `ADetailer` reminders will only show once     
Change `WD Tagger` now support category select        
Bugs fix       


2026.01.01 v2.1.0           
Add `Mira Image Tiled Upscaler`         
  Requires [ComfyUI_Mira](https://github.com/mirabarukaso/ComfyUI_Mira) 0.5.6.0 or above         
  Requires [MiraSubPack](https://github.com/mirabarukaso/ComfyUI_MiraSubPack)           
Improved window display method        
Bugs fix


2025.12.29 v2.0.2           
Change `Default` to `waiIllustriousSDXL_v160.safetensors`       
Bug fix


2025.12.28 v2.0.1           
Bugs fix         


2025.12.19 v2.0.0       
Update thumb image and character list to `waiIllustriousSDXL_v160`      


2025.12.02 v1.17.0       
Add `Regional Condition` support for A1111/Forge       
  Requires [sd-webui-regional-prompter](https://github.com/hako-mikan/sd-webui-regional-prompter)         


2025.11.28 v1.16.9       
Bugfix ComfyUI incorrectly selected the EPS method when performing Hires-fix with Vpred model      
Bugfix Hires-fix models list is not reset properly when switching API interface      


2025.11.22 v1.16.8       
Add `Show Metadata` display image metadata in a more readable format        


2025.11.19 v1.16.7       
Bugs fix         


2025.11.10 v1.16.6        
Add `extra_model_paths.yaml` from ComfyUI root now supports `upscale_models`[#58]           


2025.11.10 v1.16.5        
Add `Seed info` to queue slot       
Change CombyUI Backend Auto select 1st upscaler model in list when loading elder settings.json        


2025.11.09 v1.16.4       
Bug fix       
 Views and Characters weight not stored in settings file       
 

2025.11.08 v1.16.3       
Bug fix      
 A1111/Forge Neo - ADetailer/Controlnet always on          


2025.11.07 v1.16.2       
Bug fix
 A fake `same prompt` error appears in the ComfyUI backend when the `Delete` button is clicked too frequently in queue manager.     


2025.11.07 v1.16.1       
Add `ADetailer` for ComfyUI [#49]         
Add more clear `Pause marker` when `Enable Generate` unchecked      
Adjust tabs order       
Bugs fix      


2025.11.06 v1.16.0       
Add `ADetailer` for A1111(WebUI/Forge Neo) [#49]       
Add `Queue Manager` slot [#48]       
Change `Skip/Cancel` buttons' position to `Thumb Preview`           
Change `Hires Fix` now uses real model name for both backend       
 To update the previous version configuration file, first select your preferred upscaler model and then save the configuration file.             
Improved nested random [#50]            
Improved generate preview display       
Bugs fix      

A1111 Important Changes:         
 `ControlNet` now limit supports Forge based A1111         
 `Upscaler`, `Control Processor`, `ADetailer`  lists have to be read from the API.       
 The default ADetailer model list will be updated after the first generation. Simply start generating an image as normal.       

Controlnet notes for A1111/Forge:      
 For ComfyUI and A1111, `Post` directly feed the processed image to controlnet model without requiring Processor Model preprocessing. They accepts `none` as preProcessModel.       
 But Forge based controlnet DOES NOT support `none` as preProcessModel, it accepts `None`. 
 Unfortunately, it's impossible to determine whether it's A1111 or Forge from API perspective, so WebUI uses `On` by default in all cases. Choose the proper `none` or `None` for A1111 or Forge yourself.        

Upscaler notes for A1111/Forge Neo:        
A1111 uses a name-based upscaler model list. The `static upscaler list` should work, and will update to API list after the first generate.             

Forge uses a file-based upscaler model list. But it's messy! 
  **IMPORTANT: If the upscale_models folder is NOT exist, SAA will use static upscaler list as A1111**  
  **If you're confused about how to do it, don't panic—just run generate once, and HiFix model list will update properly.**          
  The solution:   
  1. Create a folder called `upscale_models` inside the `models` folder and put all your upscaler models in it.              
  2. Create a symbolic link named after the upscaler model folder, e.g. `ESRGAN`, which points to `upscale_models`.            
  3. Restart your Forge. The `Hires Fix` model should now work and will update to API list after the first generate.      


2025.11.02 v1.15.5       
Add random string selector with square bracket parsing [#47]       


2025.10.30 v1.15.4       
Improved reload Model/LoRA/ControlNet trigger [#45]          
 Model list will not reset to `Default` if selected model exist        
 All exist LoRA/ControlNet slots will update their list to latest       
 Missing model LoRA/ControlNet slots will automatically remove after reload         


2025.10.28 v1.15.3      
Add `iTxt` and `zTxt` support for metadata reader      
Fix When the same prompt is rejected by the ComfyUI backend, an ambiguous error message is displayed in SAA        


2025.10.23 v1.15.2     
Bugfix: [#43] An error in `Image Info` caused by an empty tagger model folder        


2025.10.23 v1.15.1     
More precise handling of tags containing colons        


2025.10.22 v1.15.0     
Code Refactoring      

Improve tag completion feature and Chinese translation      
  Add new Chinese translation file by **Kiratian(天痕)**      
  Add category group mark for tags        
  Imporve default tag search mode        

Bug fix
  Fix `Rating` tag missing for `WD Tagger`        
  Fix Sampler/Scheduler mismatch during switch settings         
  Fix SAA/SAAC WebUI generating stop polling preview image by clicking Generate in another SAA/SAAC window        
  Fix WebUI IPAdapter reference image resize mismatch        
  Fix AI prompt `<think>` `</think>` content not trimmed       
  Minor bug fixes


2025.10.15 v1.14.6      
Bug fix       


2025.10.08 v1.14.5      
Add WS health check for ComfyUI Backend             
Change ComfyUI IPAdapter reference image to square           
Bug fix       


2025.10.06 v1.14.4     
Bug fix      

v1.14.3      
Add Category support for `Image Tagger`     
  Add `Camie` tagger support    

v1.14.2     
Remove uselesss hardware acceleration code     


2025.10.05 v1.14.1     
Improve `Image Tagger` image process             
  Change Subprocess timeout 5s to 10s     
  Bug fix      


2025.10.05 v1.14.0      
Add `Image Tagger`      
  Native feature, not backend API call       
  Supports `CL` and `WD` tagger       


2025.09.26 v1.13.2       
Rename `Create Prompt` to `Create Single Image` [#41]       


2025.09.24 v1.13.1       
Add `Enumerate` for `JSON/CSV`         
  Iterate through all the elements of the list in a sequential order     
  Only work in `Batch (Random)` mode      
  Single model `Create Prompt` will `Enumerate` run as `Random`      


2025.09.24 v1.13.0       
Add test function for ComfyUI backend [#39]      
  Load `extra_model_paths.yaml` from ComfyUI root folder to add more Models/LoRAs/ControlNets from A1111       


2025.09.18 v1.12.6       
Add more Vpred auto detect for ComfyUI      


2025.09.11 v1.12.5       
Change Character List search input will not reset by click [#35]      


2025.09.03 v1.12.4       
Bugfix remove quotation marks `"` from csv data item          


2025.08.24 v1.12.3       
Bugfix copy metadata return `[object]`      
Bugfix SAA hangs when using ComfyUI convert single preview controlNet image with new pre-processor       


2025.08.18 v1.12.2      
Add `IP Adapter` models for ComfyUI       
 - IPA required https://github.com/sipherxyz/comfyui-art-venture         
Add `Resize by select` for `IP Adapter`      
Bugfix `A1111 ip-adapter` not working      


2025.08.18 v1.12.1      
Add `Paste (Ctrl+V)` Image/Json/Csv/Text for `Image Info Upload` window     


2025.08.17 v1.12.0      
Add custom `JSON/CSV` list       
Add `Copy Image` for ControlNet Preview      
Change ComfyUI Refiner `return_with_leftover_noise` to `enable` when `Add Noise Disable`         


2025.08.17 v1.11.2
Bugfix WebUI Mutex Lock      
Bugfix corrupted ControlNet preview image when WebUI  is Busy      


2025.08.17 v1.11.1     
Add ControlNet support for A1111(WebUI)      
Bugfix ControlNet List not update with Refresh     
Minor bug fixes     


2025.08.16 v1.11.0
Add ControlNet support for ComfyUI      
Bugfix error on load thumb image in SAA     


2025.08.06 v1.10.1      
Add Latent hires-fix for both backend      
  - Latent Upscale need at least 0.5 or higher denoise       
Bugfix Load config doesn't update upscale model list       


2025.07.30 v1.10.0     
Add metadata decode for Jpeg and Webp     
Minor bug fixes     


2025.07.25 v1.9.8          
Enable SandBox     
Remove dompurify     


2025.07.24 v1.9.7      
Add right-click menu `Hash Password` for local SAA to generate password for SAAC HTTPS      


2025.07.24 v1.9.6      
Add Login for HTTPS mode      
Add Login Audit Log    
Move `cert.pem` and `key.pem` to `html/ca`       

HTTP mode not required any audit       
HTTPS mode always required login     
Reconnect with HTTPS now required login    


2025.07.23 v1.9.5      
Add [HTTPS mode](https://github.com/mirabarukaso/character_select_stand_alone_app/blob/main/README_SAAC.md#https-mode) to solve HTTP mode clipboard issue    


2025.07.23 v1.9.4      
Bugfix and Alternative solution:     
Write to clipboard not working from remote addr with HTTP protocol       
[More information](https://webkit.org/blog/10855/async-clipboard-api/)        


2025.07.23 v1.9.3     
Minor bug fixes    

Improvements:    
Add Connection status indicator for SAAC    
Sync SAC version to SAAC    
SAAC will reconnect and re-register Callbacks after SAA restart    

Update dependencies:    
- electron 37.2.0 to 37.2.3       
- isomorphic-dompurify 2.24.0 to 2.26.0    
- ws 8.18.1 to 8.18.3    


2025.07.22 v1.9.1    
Bugfix:    
Mutex Lock for both backend    


2025.07.22 v1.9.0    
Add web client for SAA    


2025.07.18 v1.8.0    
Add WebUI(A1111) API authentication     


2025.07.03 v1.7.2
Update Electron to `37.2.0`      


2025.06.21 v1.7.1     
Bugfix:     
Dropdown zone exists when a non-image file is dropped for image information    


2025.06.19 v1.7.0     
Add wildcards(txt) support     

Bugfix:
Missing translate switch for Common and Positive prompt input      


2025.06.13 v1.6.2    
Change danbooru.csv to danbooru_e621_merged.csv      

2025.06.05 v1.6.1      
Update Electron to `36.4.0`     

Bugfix:      
Add delay for copy image if window is not focused(might.....)      
Right-click on right click menu      


2025.06.03 v1.6.0      
Add:      
More Settings in Regional Condition two      

Bugfix:      
Error in console when switching settings from LoRAs to empty      


2025.05.23 v1.5.3
Bugfix:
WebUI backend generate always report error with `imageData.startsWith.......`                
Search subfolder from only 1 depth to infinity depth [#18]               

2025.05.23 v1.5.1        
Improvements:     
More detailed error report information from A1111(WebUI) backend      
Right-click menu selections have an easier-to-read background color           
Batch size 128 to 2048    


2025.05.21 v1.5.0     
Add:     
Hires fix steps 1~100      
Spell Check en-US      


2025.05.13 v1.4.3
Bugfix:     
Interface didn't change to normal/regional by loading settings      
Prompt textbox mouse hover message error      

Change:
Regional Condition Character List now has new outline color      


2025.05.12 v1.4.1
Regional Condition Bugfix:     
Copy Tags missing     
Copy Metadata missing Right clip      
`undefined` in Info      
Character list always `None` when load settings      


2025.05.12 v1.4.0
Add:     
Regional Condition two      


2025.05.11 v1.3.0
Add:     
Error dialog for initialization phase     
`Privacy Ball` now supports custom image, try replace `data/imgs/privacy_ball.png` to your own image      
Weight adjust (0.1~2.0 step 0.1) for Character and View lists      


2025.05.09 v1.2.9
Modify code to fix security alerts    

Bugfix:
Thumb preview missing when generate with selected character           

2025.05.07 v1.2.7      
Bugfix:     
Index never choose 0 and 1      
WebUI Folder setup error in wizard     

2025.05.06 v1.2.5      
Bugfix:     
Index error after clear gallery      
[#10] Forge High-res fix doesn't work      
Comfyui High-res fix error if you don't have `waiNSFWIllustrious_v120.safetensors`       

Improvements:       
`Image Interface` Now supports whatever starts with `http` or not      


2025.05.05 v1.2.2      
Bugfix:     
Load Seting didn't work with few dropdowns      
Radiobox callback didn't return any value     


2025.05.04 v1.2.1     
Bugfix:     
Hires-Fix model select overwrite model list      


2025.05.04 v1.2.0     
Add:
Send LoRA data to slot from Common and Positive prompt      
LoRA slot now saved in setting.json      

Bugfix:     
The right click menu shows in the upper left corner after initialization     

Change:
When clicked `Send` in image information, `Landscape` will set to false, and `AI generate rule` set to None.    


2025.05.03 v1.1.1     
Add:     
CheckBox - Auto scroll to latest image in split mode.     

Bugfix:     
CheckBox callback didn't pass value back.     
CombyUI backend sometimes didn't parse WA preview data correctly in some cases, ignore those data.      


2025.05.03 v1.1.0     
Add:    
Progress information for ComfyUI and WebUI          
Right Click menu     
    Copy Image/Metadata     
    AI generate test   

Bugfix:          
A dead loop caused by sending the exactly same prompt to ComfyUI.     
Resize button missing on information overlay.     
Elements drag issue.       


2025.05.02 v1.0.0     
Initial Release, Code Completely Refactored from Python     