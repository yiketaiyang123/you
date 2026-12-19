import { LEXICON_BY_ID, resolveLexRef } from 'data:text/javascript;base64,LyoqCiAqIHNyYy9sZXhpY29uX2RhdGEuanMg4oCUIOaImOaWl+ivjeadoeW6k++8iOWUr+S4gOaVsOaNrua6kO+8iQogKiA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09CiAqIOWPo+W+hO+8mmBkb2NzL+aImOaWl+ivjeadoeihqC5tZGAgKip2MS4xMCDCtyA2MSDmnaEqKu+8iOeUqOaItyAyMDI2LTEyLTEzIOWumueov++8ieOAggogKiDml6flvJXmk47ph4znmoQgRUZGRUNUX0lEUygxMykgLyBNT0RfS0VZUygxMikgLyBGTEFUX1JBTkdFUyAvIENIRUNLX1JBTkdFUyDlhajpg6gqKuS9nOW6nyoq77yMCiAqIOmCo+S6m+aYr+W6n+ahiO+8jOS4jeS/neeVmeWFvOWuueOAguS7u+S9leaVsOWAvOWPquiupOi/meS7veaWh+S7tuOAggogKgogKiAgIOWFreexu+WvueaKl+ivjeadoSAgMzAg5p2h77yI5pat5rGfIC8g5Lmx5pifIC8g6ZWH5aSpIC8g6JqA5rW3IC8g5ouS5r2uIC8g5rGy5bed77yM5ZCEIDUg5YWD57Sg77yJCiAqICAg5qOA5a6a5Yqg5YC8ICAgICAgMTAg5p2h77yI5LqU57u0IOajgOWumisgLyDmo4DlrpriiJLvvIkKICogICDpnZ7kupTnu7Tor43mnaEgICAgMjEg5p2h77yI5Lyk5a6z56m/6YCPIDQgwrcg5oiY5paX5qOA5a6aIDcgwrcg55Sf5a2Y5YeP5LykIDcgwrcg6Kem5Y+RIDIgwrcg5b+F5LitIDHvvIkKICoKICog5pys5paH5Lu25piv57qv5pWw5o2uICsg57qv5Ye95pWw77yM5LiN56Kw5a6/5Li744CB5LiN56KwIERPTeOAgeS4jeiwgyBBSeOAggogKi8KCmV4cG9ydCBjb25zdCBMRVhJQ09OX1ZFUlNJT04gPSAndjEuMTAnOwoKLyogLS0tLS0tLS0tLS0tLS0tLSDkuKTlpZfngrnmlbDmm7Lnur/vvIjCpzLvvIkgLS0tLS0tLS0tLS0tLS0tLSAqLwoKLyoqIOWxgue6p+ezu+aVsO+8iOS8pOWus+e8qeaUvu+8m+S4g+WxguaYr+elnuWbveWMuumXtO+8jOaZrumAmueJqeWTgeS4jeinpuWPiu+8ieOAgiAqLwpleHBvcnQgY29uc3QgVElFUl9DT0VGID0gWzIuMCwgMi44LCA0LjAsIDguMCwgMTUuMCwgMzUuMCwgODAuMF07CgovKiog5Lyk5a6z54K55pWw5puy57q/77yIwqcy77yM55u05o6l6L+b5Lyk5a6z77yJ44CC57Si5byVIDAgPSAxIOe6p+OAgiAqLwpleHBvcnQgY29uc3QgRE1HX1BPSU5UUyA9IFs1LCAyMCwgNTUsIDEzMCwgMzIwLCA3NTBdOwoKLyoqIOajgOWumueCueaVsOabsue6v++8iMKnMu+8jGQyMCDliqDlgLzvvInjgILntKLlvJUgMCA9IDEg57qn44CCICovCmV4cG9ydCBjb25zdCBDSEVDS19QT0lOVFMgPSBbMiwgMywgNSwgNywgMTAsIDE0XTsKCi8qKiDlsZ7mgKcg4oaUIOWFg+e0oO+8iMKnM++8ieOAgiAqLwpleHBvcnQgY29uc3QgQVRUUl9FTEVNID0gewogICAgc3RyOiB7IGVsOiAn54G854OtJywgcHJlOiAn54eO5Y6fJywgY246ICflipvph48nIH0sCiAgICBhZ2k6IHsgZWw6ICfplJDpo44nLCBwcmU6ICfoo4LnqbonLCBjbjogJ+aVj+aNtycgfSwKICAgIGNvbjogeyBlbDogJ+ejkOWyqScsIHByZTogJ+aSvOWysycsIGNuOiAn5L2T6LSoJyB9LAogICAgaW50OiB7IGVsOiAn5Yaw5Ya3JywgcHJlOiAn5Yed6ZycJywgY246ICfmmbrlipsnIH0sCiAgICBwZXI6IHsgZWw6ICflub3lhqUnLCBwcmU6ICflub3ms4knLCBjbjogJ+eyvuelnicgfSwKfTsKCi8qIC0tLS0tLS0tLS0tLS0tLS0g6K+N5p2h57G75Z6LIC8g56ym5Y+3IC0tLS0tLS0tLS0tLS0tLS0gKi8KCi8qKiBhdHRyID0g5bGe5oCn57G777yI5bi46am777yJwrcgc3RhdHVzID0g54q25oCB57G777yI5b+F6aG75YaZ5pe25py6K+aMgee7re+8icK3IHN0YWNrID0g5pS75Ye76ZmE5YqgICovCmV4cG9ydCBjb25zdCBUWVBFUyA9IFsnYXR0cicsICdzdGF0dXMnLCAnc3RhY2snXTsKCi8qID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0KICAg5LiA44CB5YWt57G75a+55oqX6K+N5p2h77yIMzAgPSA2IOe7hCDDlyA1IOWFg+e0oO+8iQogICA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09ICovCgpjb25zdCBDT1VOVEVSX0dST1VQUyA9IFsKICAgIHsKICAgICAgICBrZXk6ICdkdWFuamlhbmcnLCBuYW1lOiAn5pat5rGfJywgaG9vazogJ2ludGVycnVwdF9hY3Rpb24nLAogICAgICAgIHZlcmI6ICfmlYzmlrnmiafooYzvvLvliqjkvZzvvL3ml7YnLCBsdk1pbjogNCwgbHZNYXg6IDYsCiAgICAgICAgdmFsdWVzOiB7IDQ6IDUwMCwgNTogMTIwMCwgNjogMjAwMCB9LCB1bml0OiAnZG1nJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ25lZycsCiAgICAgICAgbm90ZTogJ+aVjOaWueWwneivleaJp+ihjO+8u+WKqOS9nO+8veihjOS4uuaXtu+8jOmhu+S4juaWveazleiAhei/m+ihjOS4gOasoeWxnuaAp+WvueaKl+OAguWksei0peWImeivpeasoeWKqOS9nOiiq+aJk+aWre+8jOW5tuWPl+WIsOS4gOasoee9muS8pOOAguWFree6p+mineWklu+8muWvueaKl+ajgOWumiArNeOAgicsCiAgICB9LAogICAgewogICAgICAgIGtleTogJ2x1YW54aW5nJywgbmFtZTogJ+S5seaYnycsIGhvb2s6ICdkaXNydXB0X2F0dGFjaycsCiAgICAgICAgdmVyYjogJ+aVjOaWueaJp+ihjO+8u+aUu+WHu++8veaXticsIGx2TWluOiA0LCBsdk1heDogNiwKICAgICAgICB2YWx1ZXM6IHsgNDogNTAwLCA1OiAxMjAwLCA2OiAyMDAwIH0sIHVuaXQ6ICdkbWcnLAogICAgICAgIHR5cGU6ICdzdGF0dXMnLCBzaWduOiAnbmVnJywgbWlzc1JhdGU6IDAuNSwKICAgICAgICBub3RlOiAn5pWM5pa55bCd6K+V5omn6KGM77y75pS75Ye777y96KGM5Li65pe277yM6aG75LiO5pa95rOV6ICF6L+b6KGM5LiA5qyh5bGe5oCn5a+55oqX44CC5aSx6LSl5YiZ6K+l5qyh5pS75Ye7IDUwJSDokL3nqbrvvIzlubblj5fliLDkuIDmrKHnvZrkvKTjgILlha3nuqfpop3lpJbvvJrlr7nmipfmo4DlrpogKzXjgIInLAogICAgfSwKICAgIHsKICAgICAgICBrZXk6ICd6aGVudGlhbicsIG5hbWU6ICfplYflpKknLCBob29rOiAnc3VwcHJlc3NfYm90aCcsCiAgICAgICAgdmVyYjogJ+aVjOaWueaJp+ihjO+8u+WKqOS9nO+8veaIlu+8u+aUu+WHu++8veaXticsIGx2TWluOiA1LCBsdk1heDogNiwKICAgICAgICB2YWx1ZXM6IHsgNTogMTIwMCwgNjogMjQwMCB9LCB1bml0OiAnZG1nJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ25lZycsIG1pc3NSYXRlOiAwLjUsCiAgICAgICAgbm90ZTogJ+aVjOaWueWwneivleaJp+ihjO+8u+WKqOS9nO+8veaIlu+8u+aUu+WHu++8veaXtu+8jOmhu+S4juaWveazleiAhei/m+ihjOS4gOasoeWxnuaAp+WvueaKl+OAguWksei0pe+8muWKqOS9nOiiq+aJk+aWre+8iOaUu+WHu+WImSA1MCUg6JC956m677yJ77yM5bm25Y+X5Yiw5LiA5qyh572a5Lyk44CC5YWt57qn6aKd5aSW77ya5a+55oqX5qOA5a6aICs144CC57qm5p2f77ya6ZWH5aSp5LiN5LiO5pat5rGf44CB5Lmx5pif5bm25a2Y44CCJywKICAgICAgICBjb25mbGljdHNXaXRoOiBbJ2R1YW5qaWFuZycsICdsdWFueGluZyddLAogICAgfSwKICAgIHsKICAgICAgICBrZXk6ICdzaGloYWknLCBuYW1lOiAn6JqA5rW3JywgaG9vazogJ2RvdF9wY3QnLAogICAgICAgIHZlcmI6ICflkb3kuK3lkI7mjIHnu63kvrXomoAnLCBsdk1pbjogMywgbHZNYXg6IDYsCiAgICAgICAgdmFsdWVzOiB7IDM6IDUsIDQ6IDcsIDU6IDEwLCA2OiAxNCB9LCB1bml0OiAncGN0X2hwJywKICAgICAgICB0dXJuczogeyAzOiAyLCA0OiAzLCA1OiAzLCA2OiA0IH0sCiAgICAgICAgdHlwZTogJ3N0YXR1cycsIHNpZ246ICduZWcnLCBzbG90czogWyd3ZWFwb24nLCAnc2tpbGwnXSwKICAgICAgICBub3RlOiAn5q+P5Zue5ZCI5oyJ55uu5qCH5pyA5aSn55Sf5ZG955qE55m+5YiG5q+U5oyB57ut5o6J6KGA77yb5oyB57ut5Zue5ZCI5oyJ562J57qn44CC5YWt57qn6aKd5aSW77ya5a+55oqX5qOA5a6aICs144CC6ZmE5bim55qE5YW35L2T6LSf6Z2i54q25oCB55Sx5o+S5Lu26ZqP5py644CCJywKICAgIH0sCiAgICB7CiAgICAgICAga2V5OiAnanVjaGFvJywgbmFtZTogJ+aLkua9ricsIGhvb2s6ICdndWFyZF9zaGllbGQnLAogICAgICAgIHZlcmI6ICfmlYzmlrnmlLvlh7vmlr3ms5XogIXml7YnLCBsdk1pbjogNSwgbHZNYXg6IDYsCiAgICAgICAgdmFsdWVzOiB7IDU6IDM1LCA2OiA1MCB9LCB1bml0OiAncGN0X2hwJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ3BvcycsCiAgICAgICAgb25HdWFyZEJ1ZmY6IHsgc3RyOiAn5Z2a5Zu6JywgYWdpOiAn6Zeq6YG/KycsIGNvbjogJ+agvOaMoScsIGludDogJ+WBj+aWnCcsIHBlcjogJ+aKteaKlysnIH0sCiAgICAgICAgYnVmZlR1cm5zOiAyLCBtYXhUcmlnZ2VyOiAzLAogICAgICAgIG5vdGU6ICfmlYzmlrnlr7nmlr3ms5XogIXlj5HotbfvvLvmlLvlh7vvvL3ml7bpobvlr7nmipfvvJvmiJDlip/liJnmlLvlh7vooqvmiZPmlq3jgIHojrflvpfnm7jlvZPkuo7mnIDlpKfnlJ/lkb3nmb7liIbmr5TnmoTmiqTnm77jgIHlubbojrflvpfpmYTluKbmraPpnaLnirbmgIHvvIjmjIHnu60gMiDlm57lkIjvvInjgILlha3nuqfpop3lpJbvvJrlr7nmipfmo4DlrpogKzXjgILmr4/lnLrmnIDlpJrop6blj5EgMyDmrKHvvJvlj6rmjKHmlLvlh7vkuI3mjKHliqjkvZzjgIInLAogICAgfSwKICAgIHsKICAgICAgICBrZXk6ICdqaWNodWFuJywgbmFtZTogJ+axsuW3nScsIGhvb2s6ICdndWFyZF9oZWFsJywKICAgICAgICB2ZXJiOiAn5pWM5pa55pS75Ye75pa95rOV6ICF5pe2JywgbHZNaW46IDUsIGx2TWF4OiA2LAogICAgICAgIHZhbHVlczogeyA1OiAyOCwgNjogNDAgfSwgdW5pdDogJ3BjdF9ocCcsCiAgICAgICAgdHlwZTogJ3N0YXR1cycsIHNpZ246ICdwb3MnLAogICAgICAgIG9uR3VhcmRCdWZmOiB7IHN0cjogJ+WdmuWbuicsIGFnaTogJ+mXqumBvysnLCBjb246ICfmoLzmjKEnLCBpbnQ6ICflgY/mlpwnLCBwZXI6ICfmirXmipcrJyB9LAogICAgICAgIGJ1ZmZUdXJuczogMiwgbWF4VHJpZ2dlcjogMywKICAgICAgICBub3RlOiAn5LiO5ouS5r2u5ZCM5p6E77yM5oqK5oqk55u+5o2i5oiQ55yf5a6e5Zue5aSN44CC5q+P5Zy65pyA5aSa6Kem5Y+RIDMg5qyh77yb5Y+q5oyh5pS75Ye75LiN5oyh5Yqo5L2c44CCJywKICAgIH0sCl07Cgpjb25zdCBBVFRSX0tFWVMgPSBbJ3N0cicsICdhZ2knLCAnY29uJywgJ2ludCcsICdwZXInXTsKCmNvbnN0IGNvdW50ZXJFbnRyaWVzID0gW107CmZvciAoY29uc3QgZyBvZiBDT1VOVEVSX0dST1VQUykgewogICAgZm9yIChjb25zdCBhdHRyIG9mIEFUVFJfS0VZUykgewogICAgICAgIGNvbnN0IGUgPSBBVFRSX0VMRU1bYXR0cl07CiAgICAgICAgY291bnRlckVudHJpZXMucHVzaCh7CiAgICAgICAgICAgIGlkOiBnLmtleS50b1VwcGVyQ2FzZSgpICsgJ18nICsgYXR0ci50b1VwcGVyQ2FzZSgpLAogICAgICAgICAgICBuYW1lOiBlLnByZSArIGcubmFtZSwKICAgICAgICAgICAgY2F0OiAnY291bnRlcicsCiAgICAgICAgICAgIGdyb3VwOiBnLmtleSwKICAgICAgICAgICAgZ3JvdXBOYW1lOiBnLm5hbWUsCiAgICAgICAgICAgIHR5cGU6IGcudHlwZSwKICAgICAgICAgICAgc2lnbjogZy5zaWduLAogICAgICAgICAgICBob29rOiBnLmhvb2ssCiAgICAgICAgICAgIHNsb3RzOiBnLnNsb3RzIHx8IFsnc2tpbGwnXSwKICAgICAgICAgICAgYXR0ciwKICAgICAgICAgICAgdnM6IGF0dHIsCiAgICAgICAgICAgIGVsOiBlLmVsLAogICAgICAgICAgICBsdk1pbjogZy5sdk1pbiwKICAgICAgICAgICAgbHZNYXg6IGcubHZNYXgsCiAgICAgICAgICAgIHVuaXQ6IGcudW5pdCwKICAgICAgICAgICAgdmFsdWVzOiB7IC4uLmcudmFsdWVzIH0sCiAgICAgICAgICAgIHR1cm5zOiBnLnR1cm5zID8geyAuLi5nLnR1cm5zIH0gOiB1bmRlZmluZWQsCiAgICAgICAgICAgIG1pc3NSYXRlOiBnLm1pc3NSYXRlLAogICAgICAgICAgICBvbkd1YXJkQnVmZjogZy5vbkd1YXJkQnVmZiA/IGcub25HdWFyZEJ1ZmZbYXR0cl0gOiB1bmRlZmluZWQsCiAgICAgICAgICAgIGJ1ZmZUdXJuczogZy5idWZmVHVybnMsCiAgICAgICAgICAgIG1heFRyaWdnZXI6IGcubWF4VHJpZ2dlciwKICAgICAgICAgICAgY29uZmxpY3RzV2l0aDogZy5jb25mbGljdHNXaXRoID8gWy4uLmcuY29uZmxpY3RzV2l0aF0gOiB1bmRlZmluZWQsCiAgICAgICAgICAgIG5vdGU6IGcubm90ZSwKICAgICAgICAgICAgZG9jOiAnwqc0JywKICAgICAgICB9KTsKICAgIH0KfQoKLyogPT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PQogICDkuozjgIHmo4DlrprliqDlgLzvvIgxMCA9IOS6lOe7tCDDlyDmraPotJ/vvIkKICAgPT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PSAqLwoKY29uc3QgY2hlY2tFbnRyaWVzID0gW107CmZvciAoY29uc3QgYXR0ciBvZiBBVFRSX0tFWVMpIHsKICAgIGNvbnN0IGNuID0gQVRUUl9FTEVNW2F0dHJdLmNuOwogICAgY2hlY2tFbnRyaWVzLnB1c2goewogICAgICAgIGlkOiAnQ0hFQ0tVUF8nICsgYXR0ci50b1VwcGVyQ2FzZSgpLAogICAgICAgIG5hbWU6IGNuICsgJ+ajgOWumisnLAogICAgICAgIGNhdDogJ2NoZWNrJywgZ3JvdXA6ICdjaGVja191cCcsIGdyb3VwTmFtZTogJ+ajgOWumisnLAogICAgICAgIHR5cGU6ICdhdHRyJywgc2lnbjogJ3BvcycsIGhvb2s6ICdjaGVja191cCcsCiAgICAgICAgc2xvdHM6IFsnd2VhcG9uJywgJ3NraWxsJywgJ2FybW9yJywgJ2FjY2Vzc29yeSddLAogICAgICAgIGF0dHIsIHZzOiBhdHRyLCBlbDogQVRUUl9FTEVNW2F0dHJdLmVsLAogICAgICAgIGx2TWluOiAyLCBsdk1heDogNiwgdW5pdDogJ3B0JywKICAgICAgICB2YWx1ZXM6IHsgMjogMywgMzogNSwgNDogNywgNTogMTAsIDY6IDE0IH0sCiAgICAgICAgbm90ZTogY24gKyAn5qOA5a6a5Yqg5YC877yI5bGe5oCn57G777yM5YaZ77y75bi46am777y977yJ44CCJywKICAgICAgICBkb2M6ICfCpzUnLAogICAgfSk7CiAgICBjaGVja0VudHJpZXMucHVzaCh7CiAgICAgICAgaWQ6ICdDSEVDS0RPV05fJyArIGF0dHIudG9VcHBlckNhc2UoKSwKICAgICAgICBuYW1lOiBjbiArICfmo4DlrpotJywKICAgICAgICBjYXQ6ICdjaGVjaycsIGdyb3VwOiAnY2hlY2tfZG93bicsIGdyb3VwTmFtZTogJ+ajgOWumi0nLAogICAgICAgIHR5cGU6ICdzdGF0dXMnLCBzaWduOiAnbmVnJywgaG9vazogJ2NoZWNrX2Rvd24nLAogICAgICAgIHNsb3RzOiBbJ3dlYXBvbicsICdza2lsbCddLAogICAgICAgIGF0dHIsIHZzOiBhdHRyLCBlbDogQVRUUl9FTEVNW2F0dHJdLmVsLAogICAgICAgIGx2TWluOiAzLCBsdk1heDogNiwgdW5pdDogJ3B0JywKICAgICAgICB2YWx1ZXM6IHsgMzogNSwgNDogNywgNTogMTAsIDY6IDE0IH0sCiAgICAgICAgbm90ZTogY24gKyAn5qOA5a6a5YeP5YC877yI6LSf6Z2i54q25oCB77yM5b+F6aG75YaZ5pe25py6K+aMgee7re+8ieOAgicsCiAgICAgICAgZG9jOiAnwqc1JywKICAgIH0pOwp9CgovKiA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09CiAgIOS4ieOAgemdnuS6lOe7tOivjeadoe+8iDIxIOadoe+8iQogICA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09ICovCgpjb25zdCBvdGhlckVudHJpZXMgPSBbCiAgICAvKiDCpzYuMSDkvKTlrrPkuI7nqb/pgI/vvIg077yJICovCiAgICB7CiAgICAgICAgaWQ6ICdGTEFUX0RNRycsIG5hbWU6ICfpop3lpJblm7rlrprkvKTlrrMnLCBjYXQ6ICdvdGhlcicsIGdyb3VwOiAnZG1nJywKICAgICAgICB0eXBlOiAnc3RhY2snLCBzaWduOiAncG9zJywgaG9vazogJ2ZsYXRfZG1nJywKICAgICAgICBzbG90czogWyd3ZWFwb24nLCAnc2tpbGwnXSwgbHZNaW46IDEsIGx2TWF4OiA2LCB1bml0OiAncHQnLAogICAgICAgIHZhbHVlczogeyAxOiA1LCAyOiAyMCwgMzogNTUsIDQ6IDEzMCwgNTogMzIwLCA2OiA3NTAgfSwKICAgICAgICBub3RlOiAn55u05o6l6L+b5Lyk5a6z55qE5Zu65a6a54K55pWw77yI6LWw5Lyk5a6z54K55pWw5puy57q/77yJ44CCJywgZG9jOiAnwqc2LjEnLAogICAgfSwKICAgIHsKICAgICAgICBpZDogJ1RSVUVfRE1HJywgbmFtZTogJ+ecn+WunuS8pOWusycsIGNhdDogJ290aGVyJywgZ3JvdXA6ICdkbWcnLAogICAgICAgIHR5cGU6ICdzdGF0dXMnLCBzaWduOiAncG9zJywgaG9vazogJ3RydWVfZG1nJywKICAgICAgICBzbG90czogWydza2lsbCddLCBsdk1pbjogNCwgbHZNYXg6IDYsIHVuaXQ6ICdwdCcsCiAgICAgICAgdmFsdWVzOiB7IDQ6IDgwLCA1OiAxOTAsIDY6IDQ1MCB9LAogICAgICAgIG5vdGU6ICfml6Dop4blh4/lhY3kuI7mipfmgKfnmoTnnJ/lrp7kvKTlrrPjgIInLCBkb2M6ICfCpzYuMScsCiAgICB9LAogICAgewogICAgICAgIGlkOiAnSUdOT1JFX1NISUVMRCcsIG5hbWU6ICflv73nm74nLCBjYXQ6ICdvdGhlcicsIGdyb3VwOiAnZG1nJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ3BvcycsIGhvb2s6ICdpZ25vcmVfc2hpZWxkJywKICAgICAgICBzbG90czogWyd3ZWFwb24nLCAnc2tpbGwnXSwgbHZNaW46IDQsIGx2TWF4OiA2LCB1bml0OiAncGN0JywKICAgICAgICB2YWx1ZXM6IHsgNDogNDAsIDU6IDcwLCA2OiAxMDAgfSwKICAgICAgICBub3RlOiAn5oyJ55m+5YiG5q+U5peg6KeG55uu5qCH5oqk55u+44CCJywgZG9jOiAnwqc2LjEnLAogICAgfSwKICAgIHsKICAgICAgICBpZDogJ0FSTU9SX1BFTicsIG5hbWU6ICfnoLTnlLInLCBjYXQ6ICdvdGhlcicsIGdyb3VwOiAnZG1nJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ3BvcycsIGhvb2s6ICdhcm1vcl9wZW4nLAogICAgICAgIHNsb3RzOiBbJ3dlYXBvbicsICdza2lsbCddLCBsdk1pbjogMywgbHZNYXg6IDYsIHVuaXQ6ICdwY3QnLAogICAgICAgIHZhbHVlczogeyAzOiAxNSwgNDogMjUsIDU6IDM1LCA2OiA1MCB9LAogICAgICAgIG5vdGU6ICfmjInnmb7liIbmr5TliYrlh4/nm67moIfpmLLlvqHjgIInLCBkb2M6ICfCpzYuMScsCiAgICB9LAoKICAgIC8qIMKnNi4yIOaImOaWl+ajgOWumu+8iDfvvIkgKi8KICAgIHsKICAgICAgICBpZDogJ0hJVF9VUCcsIG5hbWU6ICflkb3kuK0rJywgY2F0OiAnb3RoZXInLCBncm91cDogJ2NoZWNrJywKICAgICAgICB0eXBlOiAnYXR0cicsIHNpZ246ICdwb3MnLCBob29rOiAnaGl0X3VwJywKICAgICAgICBzbG90czogWyd3ZWFwb24nLCAnc2tpbGwnXSwgbHZNaW46IDMsIGx2TWF4OiA2LCB1bml0OiAncHQnLAogICAgICAgIHZhbHVlczogeyAzOiA1LCA0OiA3LCA1OiAxMCwgNjogMTQgfSwKICAgICAgICBub3RlOiAn5ZG95Lit5qOA5a6a5Yqg5YC844CCJywgZG9jOiAnwqc2LjInLAogICAgfSwKICAgIHsKICAgICAgICBpZDogJ0hJVF9ET1dOJywgbmFtZTogJ+WRveS4rS0nLCBjYXQ6ICdvdGhlcicsIGdyb3VwOiAnY2hlY2snLAogICAgICAgIHR5cGU6ICdzdGF0dXMnLCBzaWduOiAnbmVnJywgaG9vazogJ2hpdF9kb3duJywKICAgICAgICBzbG90czogWydza2lsbCddLCBsdk1pbjogMywgbHZNYXg6IDYsIHVuaXQ6ICdwdCcsCiAgICAgICAgdmFsdWVzOiB7IDM6IDUsIDQ6IDcsIDU6IDEwLCA2OiAxNCB9LAogICAgICAgIG5vdGU6ICflkb3kuK3mo4Dlrprlh4/lgLzvvIjotJ/pnaLvvInjgIInLCBkb2M6ICfCpzYuMicsCiAgICB9LAogICAgewogICAgICAgIGlkOiAnRVZBX1VQJywgbmFtZTogJ+mXqumBvysnLCBjYXQ6ICdvdGhlcicsIGdyb3VwOiAnY2hlY2snLAogICAgICAgIHR5cGU6ICdhdHRyJywgc2lnbjogJ3BvcycsIGhvb2s6ICdldmFfdXAnLAogICAgICAgIHNsb3RzOiBbJ3NraWxsJywgJ2FybW9yJywgJ2FjY2Vzc29yeSddLCBsdk1pbjogMywgbHZNYXg6IDYsIHVuaXQ6ICdwdCcsCiAgICAgICAgdmFsdWVzOiB7IDM6IDUsIDQ6IDcsIDU6IDEwLCA2OiAxNCB9LAogICAgICAgIG5vdGU6ICfpl6rpgb/mo4DlrprliqDlgLzjgIInLCBkb2M6ICfCpzYuMicsCiAgICB9LAogICAgewogICAgICAgIGlkOiAnRVZBX0RPV04nLCBuYW1lOiAn6Zeq6YG/LScsIGNhdDogJ290aGVyJywgZ3JvdXA6ICdjaGVjaycsCiAgICAgICAgdHlwZTogJ3N0YXR1cycsIHNpZ246ICduZWcnLCBob29rOiAnZXZhX2Rvd24nLAogICAgICAgIHNsb3RzOiBbJ3dlYXBvbicsICdza2lsbCddLCBsdk1pbjogMywgbHZNYXg6IDYsIHVuaXQ6ICdwdCcsCiAgICAgICAgdmFsdWVzOiB7IDM6IDUsIDQ6IDcsIDU6IDEwLCA2OiAxNCB9LAogICAgICAgIG5vdGU6ICfpl6rpgb/mo4Dlrprlh4/lgLzvvIjotJ/pnaLvvInjgIInLCBkb2M6ICfCpzYuMicsCiAgICB9LAogICAgewogICAgICAgIGlkOiAnSU5JVF9VUCcsIG5hbWU6ICflhYjmlLsrJywgY2F0OiAnb3RoZXInLCBncm91cDogJ2NoZWNrJywKICAgICAgICB0eXBlOiAnYXR0cicsIHNpZ246ICdwb3MnLCBob29rOiAnaW5pdF91cCcsCiAgICAgICAgc2xvdHM6IFsnd2VhcG9uJywgJ3NraWxsJ10sIGx2TWluOiAzLCBsdk1heDogNiwgdW5pdDogJ3B0JywKICAgICAgICB2YWx1ZXM6IHsgMzogNSwgNDogNywgNTogMTAsIDY6IDE0IH0sCiAgICAgICAgbm90ZTogJ+WFiOaUu+WKoOWAvO+8iOaOkuW6j+adg++8ieOAguihqOWGheayoeacieWFiOaUu+KIkuivjeadoeOAgicsIGRvYzogJ8KnNi4yJywKICAgIH0sCiAgICB7CiAgICAgICAgaWQ6ICdSRVNJU1RfVVAnLCBuYW1lOiAn5oq15oqXKycsIGNhdDogJ290aGVyJywgZ3JvdXA6ICdjaGVjaycsCiAgICAgICAgdHlwZTogJ2F0dHInLCBzaWduOiAncG9zJywgaG9vazogJ3Jlc2lzdF91cCcsCiAgICAgICAgc2xvdHM6IFsnYXJtb3InLCAnYWNjZXNzb3J5JywgJ3NraWxsJ10sIGx2TWluOiAzLCBsdk1heDogNiwgdW5pdDogJ3B0JywKICAgICAgICB2YWx1ZXM6IHsgMzogNSwgNDogNywgNTogMTAsIDY6IDE0IH0sCiAgICAgICAgbm90ZTogJ+eKtuaAgeaKteaKl+WKoOWAvOOAgicsIGRvYzogJ8KnNi4yJywKICAgIH0sCiAgICB7CiAgICAgICAgaWQ6ICdSRVNJU1RfRE9XTicsIG5hbWU6ICfmirXmipctJywgY2F0OiAnb3RoZXInLCBncm91cDogJ2NoZWNrJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ25lZycsIGhvb2s6ICdyZXNpc3RfZG93bicsCiAgICAgICAgc2xvdHM6IFsnc2tpbGwnXSwgbHZNaW46IDMsIGx2TWF4OiA2LCB1bml0OiAncHQnLAogICAgICAgIHZhbHVlczogeyAzOiA1LCA0OiA3LCA1OiAxMCwgNjogMTQgfSwKICAgICAgICBub3RlOiAn54q25oCB5oq15oqX5YeP5YC877yI6LSf6Z2i77yJ44CCJywgZG9jOiAnwqc2LjInLAogICAgfSwKCiAgICAvKiDCpzYuMyDnlJ/lrZjkuI7lh4/kvKTvvIg377yJICovCiAgICB7CiAgICAgICAgaWQ6ICdIRUFMJywgbmFtZTogJ+WbnuWkjScsIGNhdDogJ290aGVyJywgZ3JvdXA6ICdzdXJ2aXZlJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ3BvcycsIGhvb2s6ICdoZWFsJywKICAgICAgICBzbG90czogWydza2lsbCcsICdhY2Nlc3NvcnknXSwgbHZNaW46IDEsIGx2TWF4OiA2LCB1bml0OiAncGN0X2hwJywKICAgICAgICB2YWx1ZXM6IHsgMTogMTAsIDI6IDE1LCAzOiAyMCwgNDogMjgsIDU6IDM4LCA2OiA1MCB9LAogICAgICAgIG5vdGU6ICfmjInmnIDlpKfnlJ/lkb3nmb7liIbmr5Tlm57lpI3jgIInLCBkb2M6ICfCpzYuMycsCiAgICB9LAogICAgewogICAgICAgIGlkOiAnU0hJRUxEJywgbmFtZTogJ+aKpOebvicsIGNhdDogJ290aGVyJywgZ3JvdXA6ICdzdXJ2aXZlJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ3BvcycsIGhvb2s6ICdzaGllbGQnLAogICAgICAgIHNsb3RzOiBbJ3NraWxsJ10sIGx2TWluOiAxLCBsdk1heDogNiwgdW5pdDogJ3BjdF9ocCcsCiAgICAgICAgdmFsdWVzOiB7IDE6IDEyLCAyOiAxOCwgMzogMjYsIDQ6IDM2LCA1OiA0OCwgNjogNjIgfSwKICAgICAgICBub3RlOiAn5oyJ5pyA5aSn55Sf5ZG955m+5YiG5q+U55Sf5oiQ5oqk55u+77yM5YWI5LqO55Sf5ZG95omj6Zmk44CCJywgZG9jOiAnwqc2LjMnLAogICAgfSwKICAgIHsKICAgICAgICBpZDogJ0ZPUlRJRlknLCBuYW1lOiAn5Z2a5Zu6JywgY2F0OiAnb3RoZXInLCBncm91cDogJ3N1cnZpdmUnLAogICAgICAgIHR5cGU6ICdhdHRyJywgc2lnbjogJ3BvcycsIGhvb2s6ICdmb3J0aWZ5JywKICAgICAgICBzbG90czogWydza2lsbCcsICdhcm1vciddLCBsdk1pbjogMSwgbHZNYXg6IDYsIHVuaXQ6ICdwY3QnLAogICAgICAgIHZhbHVlczogeyAxOiAzLCAyOiA1LCAzOiA4LCA0OiAxMiwgNTogMTcsIDY6IDI0IH0sCiAgICAgICAgbm90ZTogJ+WHj+S8pOeZvuWIhuavlOOAgicsIGRvYzogJ8KnNi4zJywKICAgIH0sCiAgICB7CiAgICAgICAgaWQ6ICdCTE9DSycsIG5hbWU6ICfmoLzmjKEnLCBjYXQ6ICdvdGhlcicsIGdyb3VwOiAnc3Vydml2ZScsCiAgICAgICAgdHlwZTogJ3N0YXR1cycsIHNpZ246ICdwb3MnLCBob29rOiAnYmxvY2snLAogICAgICAgIHNsb3RzOiBbJ3NraWxsJ10sIGx2TWluOiAyLCBsdk1heDogNiwgdW5pdDogJ3BjdCcsCiAgICAgICAgdmFsdWVzOiB7IDI6IDQ1LCAzOiA1NSwgNDogNjUsIDU6IDcyLCA2OiA4MCB9LAogICAgICAgIG5vdGU6ICfmjInmrKHmoLzmjKHvvIzmjInnmb7liIbmr5Tlh4/kvKTvvJvlv4XpobvlhpnjgIxOIOasoeWPl+WHu+OAjeOAgicsIGRvYzogJ8KnNi4zJywKICAgIH0sCiAgICB7CiAgICAgICAgaWQ6ICdERUZMRUNUJywgbmFtZTogJ+WBj+aWnCcsIGNhdDogJ290aGVyJywgZ3JvdXA6ICdzdXJ2aXZlJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ3BvcycsIGhvb2s6ICdkZWZsZWN0JywKICAgICAgICBzbG90czogWydza2lsbCddLCBsdk1pbjogMiwgbHZNYXg6IDYsIHVuaXQ6ICdwY3QnLAogICAgICAgIHZhbHVlczogeyAyOiA0NSwgMzogNTUsIDQ6IDY1LCA1OiA3MiwgNjogODAgfSwKICAgICAgICBub3RlOiAn5oyJ5qyh5YGP5pac77yM5oyJ55m+5YiG5q+U5YeP5Lyk77yb5b+F6aG75YaZ44CMTiDmrKHlj5flh7vjgI3jgIInLCBkb2M6ICfCpzYuMycsCiAgICB9LAogICAgewogICAgICAgIGlkOiAnVEhPUk5TJywgbmFtZTogJ+WPjemchycsIGNhdDogJ290aGVyJywgZ3JvdXA6ICdzdXJ2aXZlJywKICAgICAgICB0eXBlOiAnc3RhdHVzJywgc2lnbjogJ3BvcycsIGhvb2s6ICd0aG9ybnMnLAogICAgICAgIHNsb3RzOiBbJ3NraWxsJywgJ2FybW9yJ10sIGx2TWluOiAyLCBsdk1heDogNiwgdW5pdDogJ3BjdCcsCiAgICAgICAgdmFsdWVzOiB7IDI6IDEwLCAzOiAxNiwgNDogMjQsIDU6IDM0LCA2OiA0NSB9LAogICAgICAgIG5vdGU6ICflj5flh7vml7bmjInlr7nmlrnkvKTlrrPnmoTnmb7liIbmr5Tlj43lvLnjgIInLCBkb2M6ICfCpzYuMycsCiAgICB9LAogICAgewogICAgICAgIGlkOiAnQ09WRVInLCBuYW1lOiAn5o+05oqkJywgY2F0OiAnb3RoZXInLCBncm91cDogJ3N1cnZpdmUnLAogICAgICAgIHR5cGU6ICdzdGF0dXMnLCBzaWduOiAncG9zJywgaG9vazogJ2NvdmVyJywKICAgICAgICBzbG90czogWydza2lsbCddLCBsdk1pbjogMywgbHZNYXg6IDYsIHVuaXQ6ICdwY3QnLAogICAgICAgIHZhbHVlczogeyAzOiAyMCwgNDogMzAsIDU6IDQwLCA2OiA1MCB9LAogICAgICAgIG5vdGU6ICfmm7/lkIzlsY/lj6/op4HnmoTlj4vmlrnmib/mi4XkvKTlrrPnmoTnmb7liIbmr5TjgIInLCBkb2M6ICfCpzYuMycsCiAgICB9LAoKICAgIC8qIMKnNi40IOinpuWPke+8iDLvvIkgKi8KICAgIHsKICAgICAgICBpZDogJ0NPVU5URVInLCBuYW1lOiAn5Y+N5Ye7JywgY2F0OiAnb3RoZXInLCBncm91cDogJ3RyaWdnZXInLAogICAgICAgIHR5cGU6ICdzdGF0dXMnLCBzaWduOiAncG9zJywgaG9vazogJ2NvdW50ZXInLAogICAgICAgIHNsb3RzOiBbJ3NraWxsJ10sIGx2TWluOiAzLCBsdk1heDogNiwgdW5pdDogJ2RtZycsCiAgICAgICAgdmFsdWVzOiB7IDM6IDU1LCA0OiAxMzAsIDU6IDMyMCwgNjogNzUwIH0sCiAgICAgICAgbm90ZTogJ+iiq+aUu+WHu+WQjuWvueaUu+WHu+iAhei/m+ihjOS4gOasoeWbuuWumueCueaVsOeahOWPjeWHu+OAgicsIGRvYzogJ8KnNi40JywKICAgIH0sCiAgICB7CiAgICAgICAgaWQ6ICdBU1NJU1QnLCBuYW1lOiAn5Y2P5ZCMJywgY2F0OiAnb3RoZXInLCBncm91cDogJ3RyaWdnZXInLAogICAgICAgIHR5cGU6ICdzdGF0dXMnLCBzaWduOiAncG9zJywgaG9vazogJ2Fzc2lzdCcsCiAgICAgICAgc2xvdHM6IFsnc2tpbGwnXSwgbHZNaW46IDMsIGx2TWF4OiA2LCB1bml0OiAnZG1nJywKICAgICAgICB2YWx1ZXM6IHsgMzogNTUsIDQ6IDEzMCwgNTogMzIwLCA2OiA3NTAgfSwKICAgICAgICBub3RlOiAn5ZCM5bGP5Y+L5pa55pS75Ye75ZCM5LiA55uu5qCH5pe26L+95Yqg5Zu65a6a54K55pWw5Lyk5a6z44CCJywgZG9jOiAnwqc2LjQnLAogICAgfSwKCiAgICAvKiDCpzYuNSDlv4XkuK3vvIgx77yJICovCiAgICB7CiAgICAgICAgaWQ6ICdTVVJFX0hJVCcsIG5hbWU6ICfnu53lr7nlkb3kuK0nLCBjYXQ6ICdvdGhlcicsIGdyb3VwOiAnc3VyZScsCiAgICAgICAgdHlwZTogJ3N0YXR1cycsIHNpZ246ICdwb3MnLCBob29rOiAnc3VyZV9oaXQnLAogICAgICAgIHNsb3RzOiBbJ3NraWxsJ10sIGx2TWluOiA2LCBsdk1heDogNiwgdW5pdDogJ2ZsYWcnLAogICAgICAgIHZhbHVlczogeyA2OiAxIH0sCiAgICAgICAgbm90ZTogJ+ivpeasoeaUu+WHu+W/heWumuWRveS4re+8jOi3s+i/h+WRveS4reajgOWumu+8iOetiee6p+WPquaciSA277yJ44CCJywgZG9jOiAnwqc2LjUnLAogICAgfSwKXTsKCi8qID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0KICAg5Zub44CB5rGH5oC75LiO5p+l6K+iCiAgID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0gKi8KCmV4cG9ydCBjb25zdCBMRVhJQ09OID0gWy4uLmNvdW50ZXJFbnRyaWVzLCAuLi5jaGVja0VudHJpZXMsIC4uLm90aGVyRW50cmllc107CgpleHBvcnQgY29uc3QgTEVYSUNPTl9CWV9JRCA9IG5ldyBNYXAoTEVYSUNPTi5tYXAoZSA9PiBbZS5pZCwgZV0pKTsKZXhwb3J0IGNvbnN0IExFWElDT05fQllfTkFNRSA9IG5ldyBNYXAoTEVYSUNPTi5tYXAoZSA9PiBbZS5uYW1lLCBlXSkpOwoKLyoqIOW8leaTjuWSjOWNoemdouWFseeUqOWQjOS4gOS7veWQjeensOOAgUlEIOS4juetiee6p+WIpOWumuOAgiAqLwpleHBvcnQgZnVuY3Rpb24gcmVzb2x2ZUxleFJlZihpbnB1dCkgewogICAgY29uc3Qga2V5ID0gU3RyaW5nKHR5cGVvZiBpbnB1dCA9PT0gJ3N0cmluZycgPyBpbnB1dCA6IGlucHV0Py5pZCB8fCBpbnB1dD8ubmFtZSB8fCAnJykudHJpbSgpOwogICAgY29uc3QgZW50cnkgPSBMRVhJQ09OX0JZX0lELmdldChrZXkpIHx8IExFWElDT05fQllfTkFNRS5nZXQoa2V5KTsKICAgIGNvbnN0IGx2ID0gTnVtYmVyKGlucHV0Py5sdiA/PyAxKTsKICAgIHJldHVybiBlbnRyeSAmJiBOdW1iZXIuaXNJbnRlZ2VyKGx2KSAmJiB1c2FibGVBdChlbnRyeSwgbHYpID8geyBpZDogZW50cnkuaWQsIGx2IH0gOiBudWxsOwp9CgovKiog5oyJ57uE5Y+W6K+N5p2h44CCICovCmV4cG9ydCBmdW5jdGlvbiBieUdyb3VwKGdyb3VwKSB7CiAgICByZXR1cm4gTEVYSUNPTi5maWx0ZXIoZSA9PiBlLmdyb3VwID09PSBncm91cCk7Cn0KCi8qKiDlj5bmn5DnrYnnuqfnmoTlgLzvvJvor6XnrYnnuqfml6DlgLzvvIjmnKrop6PplIHvvInov5Tlm54gbnVsbOOAgiAqLwpleHBvcnQgZnVuY3Rpb24gdmFsdWVBdChlbnRyeSwgbGV2ZWwpIHsKICAgIGlmICghZW50cnkgfHwgIWVudHJ5LnZhbHVlcykgcmV0dXJuIG51bGw7CiAgICBjb25zdCB2ID0gZW50cnkudmFsdWVzW2xldmVsXTsKICAgIHJldHVybiB0eXBlb2YgdiA9PT0gJ251bWJlcicgPyB2IDogbnVsbDsKfQoKLyoqIOivpeetiee6p+aYr+WQpuWPr+eUqOOAgiAqLwpleHBvcnQgZnVuY3Rpb24gdXNhYmxlQXQoZW50cnksIGxldmVsKSB7CiAgICByZXR1cm4gISFlbnRyeSAmJiBsZXZlbCA+PSBlbnRyeS5sdk1pbiAmJiBsZXZlbCA8PSBlbnRyeS5sdk1heCAmJiB2YWx1ZUF0KGVudHJ5LCBsZXZlbCkgIT09IG51bGw7Cn0KCi8qKiDor6Xor43mnaHog73lkKblh7rnjrDlnKjmn5Dpg6jkvY3jgIIgKi8KZXhwb3J0IGZ1bmN0aW9uIGZpdHNTbG90KGVudHJ5LCBzbG90KSB7CiAgICBpZiAoIWVudHJ5KSByZXR1cm4gZmFsc2U7CiAgICBjb25zdCBzID0gZW50cnkuc2xvdHMgfHwgW107CiAgICByZXR1cm4gcy5pbmNsdWRlcyhzbG90KSB8fCBzLmluY2x1ZGVzKCdhbnknKTsKfQoKLyoqIOWQjOS4gOeJqeWTgeWGheaYr+WQpuWGsueqge+8iOWmgiDplYflpKkgdnMg5pat5rGf77yJ44CCICovCmV4cG9ydCBmdW5jdGlvbiBjb25mbGljdHMoYSwgYikgewogICAgaWYgKCFhIHx8ICFiKSByZXR1cm4gZmFsc2U7CiAgICBjb25zdCBsaXN0ID0gYS5jb25mbGljdHNXaXRoIHx8IFtdOwogICAgcmV0dXJuIGxpc3QuaW5jbHVkZXMoYi5ncm91cCk7Cn0KCi8qKiDlvJXmk47lv4Xpobvlrp7njrDnmoTnu5PnrpfngrnvvIhob29r77yJ44CCY29tYmF0LWtlZXBlciDnvLrku7vkuIDkuKrpg73nrpfmnKrokL3lnLDjgIIgKi8KZXhwb3J0IGNvbnN0IEhPT0tTID0gWy4uLm5ldyBTZXQoTEVYSUNPTi5tYXAoZSA9PiBlLmhvb2spKV0uc29ydCgpOwoKLyoqIOiHquajgO+8muaVsOmHj+OAgeWMuumXtOOAgeWAvOm9kOWkh+OAgWlkIOWUr+S4gOOAgui/lOWbnumXrumimOaVsOe7hO+8jOepuuaVsOe7hOWNs+mAmui/h+OAgiAqLwpleHBvcnQgZnVuY3Rpb24gYXNzZXJ0TGV4aWNvbigpIHsKICAgIGNvbnN0IGVycnMgPSBbXTsKICAgIGNvbnN0IGV4cGVjdCA9IHsgY291bnRlcjogMzAsIGNoZWNrOiAxMCwgb3RoZXI6IDIxIH07CiAgICBjb25zdCBjbnQgPSB7IGNvdW50ZXI6IDAsIGNoZWNrOiAwLCBvdGhlcjogMCB9OwogICAgY29uc3QgaWRzID0gbmV3IFNldCgpOwogICAgZm9yIChjb25zdCBlIG9mIExFWElDT04pIHsKICAgICAgICBjbnRbZS5jYXRdID0gKGNudFtlLmNhdF0gfHwgMCkgKyAxOwogICAgICAgIGlmIChpZHMuaGFzKGUuaWQpKSBlcnJzLnB1c2goJ+mHjeWkjSBpZDogJyArIGUuaWQpOwogICAgICAgIGlkcy5hZGQoZS5pZCk7CiAgICAgICAgaWYgKCFlLm5hbWUpIGVycnMucHVzaCgn57y6IG5hbWU6ICcgKyBlLmlkKTsKICAgICAgICBpZiAoIVRZUEVTLmluY2x1ZGVzKGUudHlwZSkpIGVycnMucHVzaCgndHlwZSDpnZ7ms5U6ICcgKyBlLmlkKTsKICAgICAgICBpZiAoIWUuaG9vaykgZXJycy5wdXNoKCfnvLogaG9vazogJyArIGUuaWQpOwogICAgICAgIGlmICghKGUubHZNaW4gPj0gMSAmJiBlLmx2TWF4IDw9IDYgJiYgZS5sdk1pbiA8PSBlLmx2TWF4KSkgZXJycy5wdXNoKCfnrYnnuqfljLrpl7TpnZ7ms5U6ICcgKyBlLmlkKTsKICAgICAgICBmb3IgKGxldCBsdiA9IGUubHZNaW47IGx2IDw9IGUubHZNYXg7IGx2KyspIHsKICAgICAgICAgICAgaWYgKHZhbHVlQXQoZSwgbHYpID09PSBudWxsKSBlcnJzLnB1c2goJ+e8uiAnICsgbHYgKyAnIOe6p+WAvDogJyArIGUuaWQpOwogICAgICAgIH0KICAgICAgICBmb3IgKGNvbnN0IGx2IG9mIE9iamVjdC5rZXlzKGUudmFsdWVzIHx8IHt9KSkgewogICAgICAgICAgICBjb25zdCBuID0gTnVtYmVyKGx2KTsKICAgICAgICAgICAgaWYgKG4gPCBlLmx2TWluIHx8IG4gPiBlLmx2TWF4KSBlcnJzLnB1c2goJ+WAvOi2iueVjDogJyArIGUuaWQgKyAnIEAnICsgbHYpOwogICAgICAgIH0KICAgIH0KICAgIGZvciAoY29uc3QgayBvZiBPYmplY3Qua2V5cyhleHBlY3QpKSB7CiAgICAgICAgaWYgKGNudFtrXSAhPT0gZXhwZWN0W2tdKSBlcnJzLnB1c2goayArICcg5pWw6YePICcgKyBjbnRba10gKyAnIOKJoCAnICsgZXhwZWN0W2tdKTsKICAgIH0KICAgIGlmIChMRVhJQ09OLmxlbmd0aCAhPT0gNjEpIGVycnMucHVzaCgn5oC75pWwICcgKyBMRVhJQ09OLmxlbmd0aCArICcg4omgIDYxJyk7CiAgICByZXR1cm4gZXJyczsKfQoKZXhwb3J0IGRlZmF1bHQgewogICAgTEVYSUNPTl9WRVJTSU9OLCBMRVhJQ09OLCBMRVhJQ09OX0JZX0lELCBMRVhJQ09OX0JZX05BTUUsIEhPT0tTLAogICAgVElFUl9DT0VGLCBETUdfUE9JTlRTLCBDSEVDS19QT0lOVFMsIEFUVFJfRUxFTSwKICAgIGJ5R3JvdXAsIHZhbHVlQXQsIHVzYWJsZUF0LCBmaXRzU2xvdCwgY29uZmxpY3RzLCBhc3NlcnRMZXhpY29uLAp9Owo=';

// Paths use a shared 48-unit seal. Only trusted dictionary data enters SVG.
const marks = {
    interrupt_action:'M-15 14L-5 1H-14L8-17 2-4H15L-6 17 0 4H-5',
    disrupt_attack:'M0-18L4-5 17-8 7 2 13 15 0 8-13 15-7 2-17-8-4-5Z',
    suppress_both:'M-16-12L-9 0 0-16 9 0 16-12 12 7H-12ZM-11 12H11M0 7V17',
    dot_pct:'M0-17C-4-7-14 0-12 8S5 22 11 9Q16 0 0-17ZM-6 5Q0 17 6 4Q5-2 0 3',
    guard_shield:'M0-16L15-10 12 6 0 17-12 6-15-10ZM-10-1Q-5-6 0-1T10-1M0 1V11',
    guard_heal:'M-15 5Q-5 13 0 6T15 5Q13 16 0 17T-15 5M0-17V1M-9-8H9',
    check_up:'M-14 7L0-9 14 7M-9 13L0 3 9 13M0-16V-10',
    check_down:'M-14-7L0 9 14-7M-9-13L0-3 9-13M0 16V10',
    flat_dmg:'M-15 15L3-10 16-16 10-3ZM-13 1L-1 13M-16 16L-7 7',
    true_dmg:'M0-19L5-3 16 0 5 3 0 19-5 3-16 0-5-3ZM-11-11L11 11M11-11L-11 11',
    ignore_shield:'M-6 11L-13 5-15-10 0-16 6-13M14-6L12 6 0 17M-16 16L16-16H5M16-16V-5',
    armor_pen:'M-14-10L0-16 14-10 11 6 0 16-11 6ZM3-16L-5 0H4L-1 15M-16 0H-9M9 0H16',
    hit_up:'M-16 0Q0-20 16 0Q0 20-16 0ZM0-15V15M-5 0H5',
    hit_down:'M-16 0Q0-20 16 0Q0 20-16 0ZM-13 14L13-14',
    eva_up:'M-17 10Q-6-15 16-14Q10 0-7 3M-9 10Q4 10 11 4M-4 15L4 14',
    eva_down:'M-17-9Q-6 13 16 13Q10 0-7-3M-9-10Q4-10 11-4M0-15V15',
    init_up:'M-16-10L-3 0-16 10M-4-13L11 0-4 13M16-14V14',
    resist_up:'M0-17L14-8V8L0 17-14 8V-8ZM-8 0L0-8 8 0 0 8Z',
    resist_down:'M0-17L14-8V8L0 17-14 8V-8ZM-8 0H8',
    heal:'M0 17Q-20 2-14-8Q-7-16 0-6Q7-16 14-8Q20 2 0 17ZM0-3V9M-6 3H6',
    shield:'M0-17L15-10 12 6 0 17-12 6-15-10ZM0-12V11L8 4 10-7Z',
    fortify:'M-15 14V-11H-9V-5H-3V-11H3V-5H9V-11H15V14ZM-4 14V4Q0-2 4 4V14',
    block:'M-13-11L13 11M13-11L-13 11M-14 4L-6 13M14 4L6 13M-16-1V-15H-3M16-1V-15H3',
    deflect:'M-15 10Q0 10 8-12L-3-8M8-12L13-2M-12-9L13 14',
    thorns:'M-16 7L-13-9-6 0 0-17 6 0 13-9 16 7 0 16ZM-6 5L0 10 6 5',
    cover:'M0-17L16-7 12 8 0 17-12 8-16-7ZM-10 3L0-6 10 3M-6 8L0 3 6 8',
    counter:'M-13-1A14 14 0 1 1-7 12M-17-10L-13 0-3-5M-5 6L9-8',
    assist:'M-16 0L-6-10 4 0-6 10ZM-4 0L6-10 16 0 6 10Z',
    sure_hit:'M0-13A13 13 0 1 1-.1-13M0-19V-6M0 19V6M-19 0H-6M19 0H6M0-3L3 0 0 3-3 0Z',
};
const elements = {
    str:['#ff7144','M0 0Q-9-8 0-21Q-2-12 5-10Q9-3 0 0Z'],
    agi:['#66f5ce','M-5 0Q-1-15 13-19Q3-11 3 0Z'],
    con:['#ffc35a','M-4-2L-6-13 0-19 6-13 4-2ZM0-19V-2'],
    int:['#83deff','M0 0V-22M-6-14L0-8 6-14M-4-19L0-15 4-19'],
    per:['#c69aff','M0 0Q-12-8 1-22Q-3-8 6-6Z'],
};
const groups = {
    rupture:'armor_pen ignore_shield true_dmg flat_dmg',
    bind:'interrupt_action disrupt_attack suppress_both dot_pct',
    ward:'guard_shield shield block fortify deflect cover resist_up',
    bloom:'heal guard_heal',
    echo:'thorns counter assist',
    sight:'hit_up sure_hit init_up eva_up check_up',
    curse:'hit_down eva_down check_down resist_down',
};
const colors = {rupture:'#ff865e',bind:'#c599ff',ward:'#76c6ff',bloom:'#65f5ae',echo:'#ffb75f',sight:'#ffe593',curse:'#fa77a7'};
const family = new Map(Object.entries(groups).flatMap(([f,str])=>str.split(' ').map(h=>[h,f])));
const roman = ['','Ⅰ','Ⅱ','Ⅲ','Ⅳ','Ⅴ','Ⅵ'];
export function runes(card) {
    const d = card?.domain;
    const source = d?.entries?.length ? d.entries : card?.lex;
    const out = [];
    const lines=String(card?.effectText || '').split(/\r?\n/).filter(Boolean);
    for (const x of Array.isArray(source) ? source : []) {
        const ref = resolveLexRef(x);
        if (!ref || out.some(y=>y.id===ref.id)) continue;
        const {id,lv} = ref;
        const e = LEXICON_BY_ID.get(id);
        const f = family.get(e.hook);
        const el = elements[e.attr] || elements[e.id.split('_').at(-1).toLowerCase()];
        const line=lines.findIndex(text=>text.includes('级'+e.name+'］') || text.includes('级'+e.name+']'));
        out.push({order:out.length,line:line<0 ? -1 : line,id:e.id, name:e.name, lv, hook:e.hook, group:f, path:marks[e.hook],
            color:el?.[0] || colors[f], ray:el?.[1] || elements[{ward:'con',bloom:'agi',bind:'per',rupture:'str',sight:'int',echo:'con',curse:'per'}[f]][1]});
    }
    return out.sort((a,b)=>b.lv-a.lv || a.id.localeCompare(b.id));
}
const repeat = (n,fn)=>Array.from({length:n},(_,i)=>fn(i,i*360/n)).join('');
const svg = (body,cls='')=>`<svg aria-hidden="true" class="${cls}" viewBox="-50 -50 100 100" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;
const icon = (r,k=1)=>`<path d="${r.path}" transform="scale(${k})" stroke-width="2.2"/>`;
function seal(r) {
    const n = r.lv + 3;
    return `<g style="color:${r.color}"><circle r="25"/>${repeat(n,(_,a)=>`<path transform="rotate(${a}) translate(0 -26)" d="${r.ray}" fill="currentColor" fill-opacity=".18"/>`)}
    ${r.lv>=2?'<circle r="38" stroke-dasharray="1 4"/>':''}
    ${r.lv>=3?'<circle r="45" stroke-width=".65"/>':''}
    ${r.lv>=4?repeat(n,(_,a)=>`<path transform="rotate(${a+180/n})" d="M-7-32L0-46 7-32"/>`):''}
    ${r.lv>=5?'<circle r="49" stroke-dasharray="11 3 1 3"/>':''}
    ${r.lv===6?'<path d="M0-48L42 24H-42ZM0 48L42-24H-42Z" opacity=".65"/>':''}</g>`;
}

export function crest(rs) {
    if (!rs.length) return '';
    const r=rs[0];
    return svg(`<g class="vr-spin">${seal(r)}</g>`+
        `<g style="color:${r.color}">${icon(r,1.08)}</g>`+
        repeat(rs.length,(i,a)=>`<g transform="rotate(${a}) translate(0 -38) rotate(${-a})" style="color:${rs[i].color}"><circle r="9" fill="#100f18"/>${icon(rs[i],.38)}</g>`),'vr-crest');
}
export function inscription(rs) {
    return rs.map(r=>r.name+' '+roman[r.lv]).join(' · ');
}
export function strip(rs) {
    return rs.map(r=>`<span style="color:${r.color}" title="${r.name} ${r.lv}级">${svg(icon(r,2.35))}${roman[r.lv]}</span>`).join('');
}
// Every affix contributes a separate petal and trajectory, even with equal levels.
const trails = {
    rupture:'M0 0L-4-22 0-57 4-22Z',
    bind:'M0 0Q-26-15 0-41Q26-15 0 0M0-9Q20-25 0-46Q-20-25 0-9',
    ward:'M0-6L-10-18-8-36 0-43 8-36 10-18Z',
    bloom:'M0 0Q-24-34 0-43Q24-34 0 0M0 0V-37',
    echo:'M-5-7L8-21 0-21 10-44-9-19 0-19Z',
    sight:'M0 0V-50M-8-33L0-44 8-33M-5-24L0-31 5-24',
    curse:'M0 0C-29-11 19-21-4-44C24-21-14-11 0 0Z',
};
// The engine flattens the original effect lines in order. Recover explicit
// boundaries when available, otherwise keep adjacent pairs together.
export function effectRows(rs) {
    const rows=[];
    for (const r of [...rs].sort((a,b)=>a.order-b.order)) {
        const last=rows.at(-1);
        if (!last || last.length===2 || last[0].line!==r.line) rows.push([r]);
        else last.push(r);
    }
    return rows;
}
function fusion(rs) {
    const has=g=>rs.some(r=>r.group===g);
    const designs=[];
    if (has('ward') && has('bloom')) designs.push(repeat(8,(_,a)=>`<path transform="rotate(${a})" d="M0 0Q-32-22 0-46Q32-22 0 0" stroke="#8effcc" fill="#8effcc12"/>`));
    if (has('rupture') && (has('sight') || has('bind'))) designs.push(repeat(4,(_,a)=>`<path transform="rotate(${a+45})" d="M-8-42L0-55 8-42M0-55V-21" stroke="#ffcf8b"/>`));
    if (has('echo') && has('ward')) designs.push(repeat(12,(_,a)=>`<path transform="rotate(${a})" d="M-8-38L0-51 8-38 0-42Z" fill="#ffa56166"/>`));
    if (has('bind') && (has('curse') || rs.filter(x=>x.group==='bind').length>1)) designs.push(repeat(3,(_,a)=>`<ellipse transform="rotate(${a})" rx="22" ry="48" stroke-dasharray="5 2" stroke="#baaaff"/>`));
    // One band per distinct resonance. Keep the previously drawn bands faint.
    return designs.map((d,i)=>`<g transform="scale(${[.99,.86,.73,.60][i]})"><g class="vr-resonance" style="--beat:${i}">${d}</g></g>`).join('');
}
function pairedOrbits(rs) {
    const rows=effectRows(rs);
    if (rs.length<2) return '';
    return rows.map((row,i)=>{
        const a=i*360/rows.length;
        const n=row.length===1 ? 1 : 2;
        const half=rows.length===1 ? 76 : 150/rows.length;
        return `<g transform="rotate(${a})"><g class="vr-pair" style="--beat:${i}">
            ${repeat(n,j=>{
                const r=row[j],sign=j===0?1:-1;
                const x=51*Math.sin(half*Math.PI/180),y=-51*Math.cos(half*Math.PI/180);
                return `<g transform="scale(${sign} 1)" color="${r.color}">
                   <path d="M0-51A51 51 0 0 1 ${x} ${y}" stroke-width="${.35+r.lv*.1}"/>
                   <g transform="rotate(${half*.64}) translate(0 -51) scale(${sign} 1) rotate(${-a-sign*half*.64})"><circle r="5.6" fill="#100f1c"/>${icon(r,.24)}</g>
                   <path d="${r.ray}" transform="translate(0 -51) scale(.28)" fill="currentColor"/>
                </g>`;
            })}
        </g></g>`;
    }).join('');
}
export function mandala(rs) {
    if (!rs.length) return '';
    const count=rs.length;
    const petals=repeat(count,(i,a)=>{
        const r=rs[i];
        const n=count===1 ? 6 : count===2 ? 4 : 2;
        return `<g style="color:${r.color};--delay:${i*38}ms" transform="rotate(${a/n})">${repeat(n,(_,b)=>
            `<g transform="rotate(${b})"><g class="vr-petal">
            <path d="${trails[r.group]}" transform="scale(1 ${.72+r.lv*.061})" fill="currentColor" fill-opacity=".11" stroke-width=".46"/>
            ${repeat(r.lv,j=>`<path transform="translate(0 ${-13-j*4})" d="M-1 0L0-2 1 0 0 2Z" fill="currentColor" stroke="none"/>`)}
            <path d="${r.ray}" transform="translate(0 -40) scale(.55)" stroke-width="1"/>
            </g></g>`)}</g>`;
    });
    const nodes=repeat(count,(i,a)=>{
        const r=rs[i];
        return `<g transform="rotate(${a+90}) translate(0 -41) rotate(${-a-90})" style="color:${r.color}">
            <g class="vr-node"><circle r="7.7" fill="#0c101d" stroke-width=".4"/>${icon(r,.31)}
            ${repeat(r.lv,(_,b)=>`<circle transform="rotate(${b})" cy="-7.7" r=".85" fill="currentColor" stroke="none"/>`)}</g></g>`;
    });
    return svg(`<g stroke-width=".34" color="#f9dc9b"><g class="vr-spin"><circle r="45"/><circle r="46" stroke-dasharray=".3 2.11" stroke-width="1.4"/><circle r="36"/>${fusion(rs)}</g><g class="vr-reverse">${petals}</g>${nodes}${pairedOrbits(rs)}</g>`,'vr-mandala');
}


export function burst(layer, avatar, rs, speed=1) {
    if (!layer || !avatar || !rs.length || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const b=avatar.getBoundingClientRect(), o=layer.getBoundingClientRect();
    const el=document.createElement('div');
    el.className='vr-burst';
    el.style.cssText=`left:${b.left+b.width/2-o.left}px;top:${b.top+b.height/2-o.top}px;--duration:${700/speed}ms;--size:${72+rs[0].lv*15}px`;
    el.innerHTML=svg(repeat(rs.length,(i,a)=>{
        const r=rs[i];
        return `<g transform="rotate(${a})" style="color:${r.color}">${repeat(Math.min(r.lv+2,Math.ceil(18/rs.length)),(_,b)=>`<g transform="rotate(${b+i*17})"><path transform="scale(.42 ${.4+r.lv*.09})" d="${trails[r.group]}" stroke-width="1.2" fill="currentColor" fill-opacity=".18"/></g>`)}</g>`;
    })+icon(rs[0]),'vr-rays');
    el.style.color=rs[0].color;
    el.onanimationend=e=>{if(e.target===el) el.remove();};
    while (layer.querySelectorAll('.vr-burst').length>=6) layer.querySelector('.vr-burst').remove();
    layer.appendChild(el);
}
export const runeCSS=`
.vr-crest,.vr-mandala,.vr-rays{display:block;overflow:visible;pointer-events:none;width:100%;height:100%}
.vr-pair,.vr-resonance{transform-origin:0 0;animation:vr-combine calc(235ms / var(--vr-rate,1)) calc((140ms + var(--beat)*245ms) / var(--vr-rate,1)) ease-out both}
@keyframes vr-combine{0%{opacity:0;transform:scale(.78)}45%{opacity:1;transform:scale(1)}100%{opacity:.38;transform:scale(1)}}
.vr-pair{animation-name:vr-link}
@keyframes vr-link{0%{opacity:0;transform:scale(.8)}65%{opacity:1;transform:scale(1.02)}100%{opacity:.86;transform:scale(1)}}
.vr-spin,.vr-reverse,.vr-node,.vr-petal{transform-origin:0 0}
.vr-mandala .vr-spin,.flipcard .vr-spin,.v7c:is(.on,:hover) .vr-spin{animation:vr-orbit 16s linear infinite}
.vr-reverse{animation:vr-orbit 19s linear infinite reverse}
.vr-node{animation:vr-open .5s cubic-bezier(.17,.82,.25,1.4) both}
.vr-petal{animation:vr-open .55s var(--delay) cubic-bezier(.17,.82,.25,1.25) both}
.vr-crest{filter:drop-shadow(0 0 4px var(--rune,#f2cf81))}
.v7c .v7c-sig.vr-small{outline:none;border:0;background:none}
.v7c .vr-small .vr-crest{width:36px;height:36px;margin:-3px}
.v7c:has(.vr-small){background:radial-gradient(ellipse at 50% 23%,color-mix(in srgb,var(--rune) 22%,transparent),transparent 49%),linear-gradient(150deg,#272534,#11131f 55%,#211e27)}
.vr-altar{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}
.vr-mandala{width:min(94%,65vh);height:min(94%,65vh);filter:drop-shadow(0 0 4px #e9bd8270);animation:vr-arrive .6s ease-out both}
.lane:not(.lit) .vr-altar{display:none}
.lane:has(.vr-mandala):before{display:none}
#frontFace:has(.vr-crest){background:radial-gradient(ellipse at 50% 32%,color-mix(in srgb,var(--rune) 28%,transparent),transparent 54%),linear-gradient(150deg,#242137,#0c0f18 64%,#201c26);box-shadow:inset 0 0 0 3px #12121b,inset 0 0 0 4px rgba(var(--ec),.58),0 0 26px rgba(var(--ec),.52)}
#frontFace:has(.vr-crest) .f-sig{width:66%;height:auto;aspect-ratio:1;top:32%;transform:translate(-50%,-50%);border:none}
#frontFace:has(.vr-crest) .f-glyph{display:none}
#frontFace:has(.vr-crest) .f-nm{top:58%;bottom:auto;line-height:1.2;padding:0 6%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
#frontFace:has(.vr-crest) .f-desc{top:81%;bottom:4%;font-size:clamp(7px,1vh,10px);line-height:1.45}
.vr-strip{position:absolute;top:69%;left:5%;width:90%;display:flex;justify-content:center;gap:3%;height:9%}
.vr-strip span{display:flex;align-items:center;font:10px Georgia;min-width:0}
.vr-strip svg{width:14px;max-width:70%;height:100%}
.vr-burst{position:absolute;width:var(--size);height:var(--size);pointer-events:none;animation:vr-impact var(--duration) ease-out both;filter:drop-shadow(0 0 4px currentColor)}
@keyframes vr-impact{0%{transform:translate(-50%,-50%) scale(.14) rotate(-25deg);opacity:0}18%{opacity:1}100%{transform:translate(-50%,-50%) scale(1.24) rotate(12deg);opacity:0}}
@keyframes vr-orbit{to{transform:rotate(360deg)}}
@keyframes vr-arrive{from{opacity:0;transform:scale(.48) rotate(-24deg)}to{opacity:1;transform:scale(1)}}
@keyframes vr-open{from{opacity:0;transform:scale(.1)}to{opacity:1;transform:scale(1)}}
@media(prefers-reduced-motion:reduce){.vr-mandala *,.vr-crest *,.vr-mandala{animation:none!important}}

/* Size the spell against the actual play area, including embedded previews. */
:host{min-height:0;min-width:0}
#v7-root,#app,.stage,.scr,.btl,.mid,.field,.line,.dock,.dock-wrap,.dock-pool,.statusbar,.ctrl{min-width:0}
#app,.btl{min-height:0}
.arena{container:spell / size;display:block}
.arena .lane{position:absolute;inset:0;display:block}
.arena .vr-altar{display:block;position:absolute;inset:0;margin:auto;width:80%;height:80%;max-width:100%;max-height:100%}
.arena .vr-mandala{display:block;width:100%;height:100%}
@supports (width:1cqh){
 .arena .vr-altar{width:min(75cqw,75cqh);height:min(75cqw,75cqh)}
}
.arena .lane:not(.lit) .vr-altar{display:none}
.arena .lane.lit .halo{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}
.arena .cast{display:none}
.arena .flipcard{transform-origin:center}
.arena .cardwrap.in{transition-timing-function:ease-out}
.arena .cardwrap.pre,.arena .cardwrap.out{--fromY:0px!important}
.mid .fieldlog{transition:opacity .14s}
.mid.v7-casting .fieldlog,.mid.v7-casting .turn-flag,.mid.v7-casting .place-tag{opacity:0;pointer-events:none}
.mid.v7-casting .fieldlog{visibility:hidden}
@container spell (max-height:410px) or (max-width:410px){.arena .flipcard{scale:.86}}
@container spell (max-height:330px) or (max-width:330px){.arena .flipcard{scale:.68}}
@container spell (max-height:270px) or (max-width:270px){.arena .flipcard{scale:.54}}
@container spell (max-height:216px) or (max-width:216px){.arena .flipcard{scale:.43}}
@container spell (max-height:170px) or (max-width:170px){.arena .flipcard{scale:.34}}
@media(max-width:860px){
 .arena .cardwrap .flipcard{zoom:1.14}
 .btl{padding:4px max(6px,env(safe-area-inset-right)) max(5px,env(safe-area-inset-bottom)) max(6px,env(safe-area-inset-left));gap:4px}
 .btl>.line{display:flex;align-items:center;width:min(100%,396px);gap:3px}
 .btl .line-hd{position:static;transform:none;flex:0 0 15px;line-height:1.25}
 .btl .line-hd b{width:1em;font-size:10px}
 .btl .chips{min-width:0;flex:1;overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x proximity;padding:2px}
 .btl .chip{scroll-snap-align:start}
 .btl .chip.a,.btl .chip.e{flex:0 0 clamp(93px,calc((100% - 8px)/3),118px);min-width:0;gap:4px}
 .btl .c-m,.btl .c-n b,.btl .dock-tip{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .btl .dock-pool{overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x proximity}
 .dock-pool .v7c{flex-shrink:0;scroll-snap-align:start}
 .btl .dock-tabs{flex:none}
 .btl .dock-tabs button,.btl .ctrl-btn,.btl .ctrl-grp button{font-size:11px;letter-spacing:0;min-height:30px;padding:0 5px}
 .btl .ctrl-grp button{width:30px}
 .btl .ctrl{height:auto;padding:3px;gap:4px}
 .btl .fieldlog{width:46%;padding-top:34px;justify-content:safe flex-end}
 .btl .dock .v7c-nm{font-size:10px}
 .btl .dock .v7c-desc{font-size:9px}
 .btl .dock .v7c-ft{font-size:8.5px}
}
@media(max-width:520px){
 .btl .ctrl{display:grid;grid-template-columns:1.25fr 1fr 1fr}
 .btl .ctrl-prog,.btl .c-n em{display:none}
 .btl .ctrl-grp{padding:0;gap:1px}
 .btl .ctrl-grp button{flex:1;min-width:0;width:auto}
 .btl .ctrl-btn{padding:0 2px;min-width:0}
 .btl .fieldlog{width:65%}
 .btl .chip .av{width:24px;height:24px;flex-basis:24px}
 .btl .v7c .v7c-sig.vr-small{margin-bottom:4px}
 .btl .dock-pool .v7c{width:96px}
}
@media(max-height:720px){
 .btl .dock{padding:3px;gap:2px}
 .btl .dock-pool .v7c{min-height:0;height:102px;padding:18px 4px 4px}
 .btl .dock-pool .v7c-desc{display:none}
 .btl .dock-pool .v7c-nm{margin-top:3px;height:2.4em}
 .btl .dock-pool .v7c-sig{width:23px;height:23px;flex-basis:23px}
 .btl .dock-pool .vr-small .vr-crest{width:28px;height:28px}
 .btl .chip.e,.btl .chip.a{height:52px}
 .btl .statusbar{min-height:24px;padding:2px 5px}
}
@media(max-height:590px){
 .btl{overflow-y:auto;overscroll-behavior:contain}
 .btl>.mid{min-height:118px}
 .btl .dock-pool .v7c{height:76px;padding-top:16px}
 .btl .dock-pool .v7c-ft{display:none}
 .btl .dock-pool .v7c-nm{height:1.3em}
}
@media(max-height:500px) and (min-width:560px){
 .btl{display:grid;grid-template-columns:minmax(0,1fr) 202px;grid-template-rows:auto minmax(132px,1fr) auto auto;gap:3px;padding:3px 5px}
 .btl>.line,.btl>.mid,.btl>.statusbar{grid-column:1}
 .btl>.dock{grid-column:2;grid-row:1/4;min-height:0}
 .btl>.ctrl{grid-column:1/3;grid-row:4}
 .btl>.mid{min-height:0}
 .btl .dock-wrap{min-height:0;flex:1}
 .btl .dock-pool{flex-wrap:wrap;overflow-y:auto;max-height:100%;align-content:start}
 .btl .dock-pool .v7c{width:calc(50% - 4px)}
 .btl .dock-nav,.btl .dock-tip{display:none}
 .btl>.statusbar{grid-column:2;grid-row:3;align-self:end}
 .btl>.dock{grid-row:1/3}
}

`;
