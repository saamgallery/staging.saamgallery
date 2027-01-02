# ============================================================
#  SAAM — single-file build (unframe method)
#
#  The composer (make/tpl.mk) streams ui/layout.html and inlines
#  the CSS and every JS file into one static ui/dist/index.html —
#  no bundler, no npm, just make + awk + sed. That single file plus
#  ui/img is what GitHub Pages serves.
#
#    dev  offline: the //online code is stripped, the site runs from
#         localStorage seeded by ui/demo.js. The local preview.
#    stg  online: Supabase behind every //online block, rows stamped
#         env=0, no demo seed, kept out of search. What staging serves.
#         The studio opens on the staging-only artist picker.
#         Served at staging.saam.gallery.
#    prd  online, env=1, indexable. //staging lines are stripped, so
#         the studio always asks the artist to sign in. What the
#         production repo serves at saam.gallery.
# ============================================================

BUILD_DIR := ui/dist
SRC       := ui/layout.html
MAP       := make/web.map
JS_MAP    := make/js.map
STG_MAP   := $(BUILD_DIR)/js.stg.map
COMPS     := $(wildcard ui/comps/*.js)
IMGS      := $(wildcard ui/img/*)
DEPS      := $(SRC) make/pages.js ui/layout.css ui/layout.js ui/reactivity.js ui/demo.js $(COMPS) $(MAP) $(JS_MAP)

# Where each build is served from — written into <base href>, which is
# what the router and every relative URL resolve against. dev assumes
# Live Server at the repo root; staging and production each have their
# own domain, so both are served from the root.
dev: BASE ?= /ui/dist/
stg: BASE ?= /
prd: BASE ?= /

# Each deployed build's custom domain, written into the output as CNAME.
# The domain GitHub Pages actually serves is set in each repo's Settings →
# Pages (an Actions deploy ignores the file); the CNAME records it beside
# the build so the two can be checked against each other.
stg: DOMAIN := staging.saam.gallery
prd: DOMAIN := saam.gallery

# The page is also published as 404.html: GitHub Pages serves that for
# any path it has no file for, so /<artist>/<work> loads the site and
# the router opens the right view. Online builds then run
# make/pages.js, which writes a real copy of the page for every public
# route (info pages, artists, works) with its own title, description,
# canonical link and JSON-LD, so search engines get 200 instead of 404.
# A work added after the build falls back to 404.html until the next
# build. prd also writes sitemap.xml. Needs node (on every runner).
define finish_html
	@sed -i 's#{{base}}#$(BASE)#' $(BUILD_DIR)/index.html
	@cp $(BUILD_DIR)/index.html $(BUILD_DIR)/404.html
endef

# the compose macro (vendored from the unframe kit; no submodule needed)
include make/tpl.mk

.PHONY: all dev stg prd clean

all: dev

## dev — offline single-file build, seeded from ui/demo.js
dev: $(DEPS)
	@rm -rf $(BUILD_DIR)   # start clean: no pages left over from another build
	@mkdir -p $(BUILD_DIR)/img
	$(call compose,ui/layout.js,$(JS_MAP),$(BUILD_DIR)/index.js)
	@sed -i '/\/\/online-start/,/\/\/online-end/d; /\/\/online$$/d' $(BUILD_DIR)/index.js
	$(call compose,$(SRC),$(MAP),$(BUILD_DIR)/index.html)
	$(finish_html)
	@rm -f $(BUILD_DIR)/robots.txt $(BUILD_DIR)/CNAME
	@cp $(IMGS) $(BUILD_DIR)/img/
	@echo "dev: offline build → $(BUILD_DIR)/index.html"

## stg — online build against Supabase, for the staging site
stg: $(DEPS)
	@rm -rf $(BUILD_DIR)   # start clean: no pages left over from another build
	@mkdir -p $(BUILD_DIR)/img
	@grep -v 'demo-js' $(JS_MAP) > $(STG_MAP)
	$(call compose,ui/layout.js,$(STG_MAP),$(BUILD_DIR)/index.js)
	@rm -f $(STG_MAP)
	@sed -i 's/^\(var DB_ENV *= *\)1;/\10;/' $(BUILD_DIR)/index.js
	$(call compose,$(SRC),$(MAP),$(BUILD_DIR)/index.html)
	$(finish_html)
	@node make/pages.js $(BUILD_DIR) https://$(DOMAIN) 0
	@find $(BUILD_DIR) -name '*.html' -exec sed -i 's#<meta name="robots" content="[^"]*">#<meta name="robots" content="noindex, nofollow">#' {} +
	@printf 'User-agent: *\nDisallow: /\n' > $(BUILD_DIR)/robots.txt
	@cp $(IMGS) $(BUILD_DIR)/img/
	@echo "$(DOMAIN)" > $(BUILD_DIR)/CNAME
	@echo "stg: online build (env=0) → $(BUILD_DIR)/index.html"

## prd — online build for production: sign-in only, no picker
prd: $(DEPS)
	@rm -rf $(BUILD_DIR)   # start clean: no pages left over from another build
	@mkdir -p $(BUILD_DIR)/img
	@grep -v 'demo-js' $(JS_MAP) > $(STG_MAP)
	$(call compose,ui/layout.js,$(STG_MAP),$(BUILD_DIR)/index.js)
	@rm -f $(STG_MAP)
	@sed -i '/\/\/staging$$/d' $(BUILD_DIR)/index.js
	$(call compose,$(SRC),$(MAP),$(BUILD_DIR)/index.html)
	$(finish_html)
	@node make/pages.js $(BUILD_DIR) https://$(DOMAIN) 1 --sitemap
	@printf 'User-agent: *\nAllow: /\n\nSitemap: https://$(DOMAIN)/sitemap.xml\n' > $(BUILD_DIR)/robots.txt
	@cp $(IMGS) $(BUILD_DIR)/img/
	@echo "$(DOMAIN)" > $(BUILD_DIR)/CNAME
	@echo "prd: online build (env=1) → $(BUILD_DIR)/index.html"

## clean — remove the generated output
clean:
	@rm -rf $(BUILD_DIR)
