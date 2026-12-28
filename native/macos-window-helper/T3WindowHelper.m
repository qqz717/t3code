#import "WindowCore.h"
#import <Security/Security.h>

static NSString *const bundle=@"com.t3tools.t3code";
static NSString *const binary=@"/Applications/T3 Code (Beta).app/Contents/MacOS/T3 Code (Beta)";
static NSRunningApplication *owner,*rejected;
static BOOL disabledByUser;
static AXUIElementRef app;
static CFMachPortRef tap;
static CFRunLoopSourceRef source;
static BOOL held;
static NSMutableDictionary *state,*seen,*waiting;
static NSString *path;
static NSMutableSet *tracked;

// Require the installed Beta's path, bundle ID, and measured signing leaf. A
// changed certificate disables the helper until the new release is checked.
static BOOL trusted(NSRunningApplication *candidate) {
    if (!candidate || candidate.terminated || ![candidate.bundleIdentifier isEqual:bundle] ||
        ![candidate.executableURL.path isEqual:binary]) return NO;
    SecCodeRef code=NULL;
    SecRequirementRef req=NULL;
    NSDictionary *attrs=@{(__bridge NSString *)kSecGuestAttributePid:@(candidate.processIdentifier)};
    NSString *leaf=[NSBundle.mainBundle objectForInfoDictionaryKey:@"TargetLeaf"];
    if (![leaf isKindOfClass:NSString.class] || leaf.length!=40 ||
        [leaf rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"].invertedSet].location!=NSNotFound)
        return NO;
    NSString *rule=[NSString stringWithFormat:@"identifier \"com.t3tools.t3code\" and certificate leaf = H\"%@\"",leaf];
    BOOL ok=SecCodeCopyGuestWithAttributes(NULL,(__bridge CFDictionaryRef)attrs,kSecCSDefaultFlags,&code)==errSecSuccess &&
        SecRequirementCreateWithString((__bridge CFStringRef)rule,kSecCSDefaultFlags,&req)==errSecSuccess &&
        SecCodeCheckValidity(code,kSecCSDefaultFlags,req)==errSecSuccess;
    if (code) CFRelease(code);
    if (req) CFRelease(req);
    return ok;
}
static id ax(AXUIElementRef object,CFStringRef attribute) {
    CFTypeRef value=NULL;
    if (!object || AXUIElementCopyAttributeValue(object,attribute,&value)!=kAXErrorSuccess) return nil;
    return CFBridgingRelease(value);
}
static NSString *identity(AXUIElementRef window) {
    pid_t pid=0;
    if (!window || CFGetTypeID(window)!=AXUIElementGetTypeID() || !owner || owner.terminated ||
        AXUIElementGetPid(window,&pid)!=kAXErrorSuccess || pid!=owner.processIdentifier) return nil;
    AXUIElementSetMessagingTimeout(window,0.06);
    if (![ax(window,kAXSubroleAttribute) isEqual:(__bridge NSString *)kAXStandardWindowSubrole]) return nil;
    return marker(ax(window,kAXTitleAttribute));
}
static NSNumber *numberOf(AXUIElementRef w) {
    CGWindowID n=0;
    return windowNumber && windowNumber(w,&n)==kAXErrorSuccess && n ? @(n) : nil;
}
// Examine role metadata only. Reject edit controls, embedded web views,
// terminals, and ambiguous focus without reading text, URLs or selections.
static BOOL safeFocus(id expected) {
    id obj=ax(app,kAXFocusedUIElementAttribute);
    unsigned webAreas=0;
    for (unsigned depth=0;obj && depth<16;depth++) {
        AXUIElementRef item=(__bridge AXUIElementRef)obj;
        pid_t pid=0;
        if (CFGetTypeID(item)!=AXUIElementGetTypeID() || AXUIElementGetPid(item,&pid)!=kAXErrorSuccess ||
            pid!=owner.processIdentifier) return NO;
        if ([obj isEqual:expected]) return depth>0 && webAreas==1;
        AXUIElementSetMessagingTimeout(item,0.02);
        NSString *role=ax(item,kAXRoleAttribute);
        if (!safeRole(role,&webAreas) || [ax(item,CFSTR("AXEditable")) isEqual:@YES]) return NO;
        obj=ax(item,kAXParentAttribute);
    }
    return NO;
}
static CGEventRef intercept(CGEventTapProxy proxy,CGEventType type,CGEventRef event,void *context) {
    (void)proxy; (void)context;
    if (type==kCGEventTapDisabledByTimeout || type==kCGEventTapDisabledByUserInput) {
        if (type==kCGEventTapDisabledByUserInput) disabledByUser=YES;
        held=NO;
        return event;
    }
    if (!rEvent(type,event) || (!held && !(CGEventGetFlags(event)&kCGEventFlagMaskCommand))) return event;
    @autoreleasepool {
        NSRunningApplication *front=NSWorkspace.sharedWorkspace.frontmostApplication;
        BOOL current=owner && !owner.terminated && [owner isEqual:front] && owner.active && AXIsProcessTrusted();
        id window=current?ax(app,kAXFocusedWindowAttribute):nil;
        NSString *key=window?identity((__bridge AXUIElementRef)window):nil;
        if (key && !safeFocus(window)) key=nil;
        route(type,event,current && owner.active && !owner.terminated,key,&held);
    }
    return event;
}
// A separate Dock PID tap sees secondary clicks only. On an uncertain hit
// leave both events to macOS. Never use the localized icon title as identity.
static NSRunningApplication *dockProcess;
static CFMachPortRef dockTap;
static CFRunLoopSourceRef dockSource;
static id pendingIcon;
static BOOL dockDisabled,showing,bypassNext;
static AXUIElementRef element(id item) { return (__bridge AXUIElementRef)item; }
static BOOL isT3Icon(id item) {
    if (!item || !dockProcess || dockProcess.terminated || !owner || owner.terminated || !AXIsProcessTrusted()) return NO;
    AXUIElementRef icon=element(item);
    pid_t pid=0;
    if (AXUIElementGetPid(icon,&pid)!=kAXErrorSuccess || pid!=dockProcess.processIdentifier ||
        ![ax(icon,kAXRoleAttribute) isEqual:@"AXDockItem"] ||
        ![ax(icon,kAXSubroleAttribute) isEqual:@"AXApplicationDockItem"]) return NO;
    NSURL *url=ax(icon,kAXURLAttribute);
    return [url isKindOfClass:NSURL.class] && url.isFileURL && [url.path isEqual:owner.bundleURL.path];
}
static id iconAt(CGPoint point) {
    if (!dockProcess || dockProcess.terminated) return nil;
    AXUIElementRef d=AXUIElementCreateApplication(dockProcess.processIdentifier),hit=NULL;
    if (!d) return nil;
    AXUIElementSetMessagingTimeout(d,0.025);
    AXError err=AXUIElementCopyElementAtPosition(d,point.x,point.y,&hit);
    CFRelease(d);
    id item=CFBridgingRelease(hit);
    if (err!=kAXErrorSuccess || !item) return nil;
    AXUIElementSetMessagingTimeout(element(item),0.025);
    return isT3Icon(item)?item:nil;
}
static NSString *screenAt(CGPoint point) {
    for (NSScreen *s in NSScreen.screens)
        if (CGRectContainsPoint(globalRect(s.frame),point)) return screenID(s);
    return nil;
}
static void originalMenu(id icon) {
    if (!isT3Icon(icon)) return;
    AXUIElementSetMessagingTimeout(element(icon),0.5);
    AXError result=AXUIElementPerformAction(element(icon),kAXShowMenuAction);
    if (result==kAXErrorSuccess) return;
    // A timeout can mean the menu is already open. Never repeat the action.
    fprintf(stderr,"Dock AXShowMenu returned %d, yielding to native clicks\n",(int)result);
    if (result==kAXErrorCannotComplete) bypassNext=YES;
    else dockDisabled=YES;
}
@interface T3DockMenu : NSObject
@end
@implementation T3DockMenu
- (void)nativeMenu:(NSMenuItem *)item {
    id icon=item.representedObject;
    dispatch_async(dispatch_get_main_queue(),^{ originalMenu(icon); });
}
- (void)selectWindow:(NSMenuItem *)item {
    NSDictionary *row=item.representedObject;
    if (!AXIsProcessTrusted() || ![owner isEqual:row[@"owner"]] || owner.terminated) return;
    AXUIElementRef w=element(row[@"window"]);
    NSArray *all=desktops();
    NSDictionary *current=menuSpace(all,row[@"screen"]);
    if (!current || ![current isEqual:row[@"space"]] || ![identity(w) isEqual:row[@"key"]] ||
        ![numberOf(w) isEqual:row[@"number"]] || ![desktop(all,row[@"number"]) isEqual:current]) return;
    if ([ax(w,kAXMinimizedAttribute) isEqual:@YES])
        AXUIElementSetAttributeValue(w,kAXMinimizedAttribute,kCFBooleanFalse);
    if (AXUIElementPerformAction(w,kAXRaiseAction)==kAXErrorSuccess)
        [owner activateWithOptions:0];
}
@end
static NSMenu *menuForWindows(id icon,CGPoint point,T3DockMenu *target,NSArray *windows) {
    if (!app || !isT3Icon(icon)) return nil;
    NSArray *all=desktops();
    NSString *screen=screenAt(point);
    NSDictionary *current=menuSpace(all,screen);
    if (!screen || !current || ![windows isKindOfClass:NSArray.class]) return nil;
    NSMenu *menu=[[NSMenu alloc] initWithTitle:@""];
    menu.autoenablesItems=NO;
    id focused=ax(app,kAXFocusedWindowAttribute);
    NSMutableSet *numbers=[NSMutableSet set];
    for (id obj in windows) {
        AXUIElementRef w=element(obj);
        NSString *key=identity(w);
        NSNumber *n=numberOf(w);
        if (!key || !n || [numbers containsObject:n]) continue;
        NSString *title=menuTitle(ax(w,kAXTitleAttribute),key,current,desktop(all,n));
        if (!title) continue;
        [numbers addObject:n];
        NSMenuItem *entry=[menu addItemWithTitle:title action:@selector(selectWindow:) keyEquivalent:@""];
        entry.target=target;
        entry.representedObject=@{@"owner":owner,@"window":obj,@"number":n,@"key":key,
            @"space":current,@"screen":screen};
        if ([focused isEqual:obj]) entry.state=NSControlStateValueOn;
    }
    BOOL zh=[NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
    if (!menu.numberOfItems)
        [menu addItemWithTitle:zh?@"当前桌面没有可识别的窗口":@"No identified windows on this desktop"
            action:NULL keyEquivalent:@""].enabled=NO;
    [menu addItem:NSMenuItem.separatorItem];
    NSMenuItem *native=[menu addItemWithTitle:zh?@"系统菜单（全部窗口、新建窗口…）":@"System Menu (All Windows, New Window…)"
        action:@selector(nativeMenu:) keyEquivalent:@""];
    native.target=target;
    native.representedObject=icon;
    return menu;
}
static NSMenu *buildDockMenu(id icon,CGPoint point,T3DockMenu *target) {
    if (!app || !isT3Icon(icon)) return nil;
    return menuForWindows(icon,point,target,ax(app,kAXWindowsAttribute));
}
static void showDockMenu(id icon,CGPoint point) {
    if (showing || !isT3Icon(icon)) return;
    T3DockMenu * __attribute__((objc_precise_lifetime)) target=[T3DockMenu new];
    NSMenu *menu=buildDockMenu(icon,point,target);
    if (!menu) { originalMenu(icon); return; }
    showing=YES;
    NSPoint position=NSMakePoint(point.x,NSMaxY(NSScreen.screens.firstObject.frame)-point.y);
    [menu popUpMenuPositioningItem:nil atLocation:position inView:nil];
    showing=NO;
}
static CGEventRef dockEvent(CGEventTapProxy proxy,CGEventType type,CGEventRef event,void *context) {
    (void)proxy; (void)context;
    @autoreleasepool {
        if (type==kCGEventTapDisabledByTimeout || type==kCGEventTapDisabledByUserInput) {
            pendingIcon=nil;
            if (type==kCGEventTapDisabledByUserInput) dockDisabled=YES;
            return event;
        }
        if (type==kCGEventRightMouseDown) {
            pendingIcon=nil;
            if (!dockDisabled && !showing && plainSecondary(type,CGEventGetFlags(event)) && AXIsProcessTrusted())
                pendingIcon=iconAt(CGEventGetLocation(event));
            if (pendingIcon && bypassNext) { bypassNext=NO; pendingIcon=nil; }
            return pendingIcon?NULL:event;
        }
        if (type==kCGEventRightMouseUp && pendingIcon) {
            id icon=pendingIcon;
            pendingIcon=nil;
            CGPoint point=CGEventGetLocation(event);
            if ([icon isEqual:iconAt(point)])
                dispatch_async(dispatch_get_main_queue(),^{ showDockMenu(icon,point); });
            return NULL;
        }
        return event;
    }
}
static void stopDock(void) {
    if (dockSource) { CFRunLoopRemoveSource(CFRunLoopGetMain(),dockSource,kCFRunLoopCommonModes); CFRelease(dockSource); dockSource=NULL; }
    if (dockTap) { CFMachPortInvalidate(dockTap); CFRelease(dockTap); dockTap=NULL; }
    pendingIcon=nil; dockProcess=nil;
}
static void maintainDock(void) {
    if (dockDisabled || !owner || owner.terminated || !AXIsProcessTrusted() || !windowNumber || !moveSupported()) {
        stopDock(); return;
    }
    if (dockProcess && !dockProcess.terminated && dockSource && CFMachPortIsValid(dockTap)) {
        if (!CGEventTapIsEnabled(dockTap)) CGEventTapEnable(dockTap,true);
        return;
    }
    stopDock();
    NSArray *matches=[NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.apple.dock"];
    if (matches.count!=1) return;
    NSRunningApplication *d=matches.firstObject;
    if (![d.executableURL.path isEqual:@"/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock"]) return;
    dockProcess=d;
    dockTap=CGEventTapCreateForPid(d.processIdentifier,kCGHeadInsertEventTap,kCGEventTapOptionDefault,
        CGEventMaskBit(kCGEventRightMouseDown)|CGEventMaskBit(kCGEventRightMouseUp),dockEvent,NULL);
    if (dockTap) dockSource=CFMachPortCreateRunLoopSource(NULL,dockTap,0);
    if (dockSource) CFRunLoopAddSource(CFRunLoopGetMain(),dockSource,kCFRunLoopCommonModes);
    else stopDock();
}

static void detach(void) {
    stopDock();
    if (source) { CFRunLoopRemoveSource(CFRunLoopGetMain(),source,kCFRunLoopCommonModes); CFRelease(source); source=NULL; }
    if (tap) { CFMachPortInvalidate(tap); CFRelease(tap); tap=NULL; }
    if (app) { CFRelease(app); app=NULL; }
    held=NO; owner=nil; seen=nil; waiting=nil; tracked=nil;
}
static void attach(NSRunningApplication *candidate) {
    if ([rejected isEqual:candidate]) return;
    if (!trusted(candidate)) { rejected=candidate; return; }
    rejected=nil;
    owner=candidate;
    app=AXUIElementCreateApplication(candidate.processIdentifier);
    if (!app) { detach(); return; }
    AXUIElementSetMessagingTimeout(app,0.04);
    seen=[NSMutableDictionary dictionary];
    tracked=[NSMutableSet set];
    waiting=[NSMutableDictionary dictionary];
    // An active, PID-scoped tap. No global listener and no synthetic keystrokes.
    if (!disabledByUser && AXIsProcessTrusted()) {
        tap=CGEventTapCreateForPid(candidate.processIdentifier,kCGHeadInsertEventTap,kCGEventTapOptionDefault,
            CGEventMaskBit(kCGEventKeyDown)|CGEventMaskBit(kCGEventKeyUp),intercept,NULL);
        if (tap) {
            source=CFMachPortCreateRunLoopSource(NULL,tap,0);
            if (source) CFRunLoopAddSource(CFRunLoopGetMain(),source,kCFRunLoopCommonModes);
        }
    }
    if (!source) fprintf(stderr,"PID tap unavailable, shortcut unchanged\n");
}
static BOOL readValue(AXUIElementRef w,CFStringRef attribute,AXValueType type,void *out) {
    id value=ax(w,attribute);
    return value && CFGetTypeID((__bridge CFTypeRef)value)==AXValueGetTypeID() &&
        AXValueGetValue((__bridge AXValueRef)value,type,out);
}
static CGRect frameOf(AXUIElementRef w) {
    CGRect r=CGRectZero;
    if (!readValue(w,kAXPositionAttribute,kAXValueCGPointType,&r.origin) ||
        !readValue(w,kAXSizeAttribute,kAXValueCGSizeType,&r.size)) return CGRectNull;
    return r;
}
static BOOL assign(AXUIElementRef w,CFStringRef attribute,AXValueType type,const void *in) {
    if (!AXIsProcessTrusted()) return NO;
    AXValueRef value=AXValueCreate(type,in);
    if (!value) return NO;
    AXError err=AXUIElementSetAttributeValue(w,attribute,value);
    CFRelease(value);
    return err==kAXErrorSuccess;
}
static BOOL eligible(AXUIElementRef w) {
    return [ax(w,kAXMinimizedAttribute) isEqual:@NO] && [ax(w,CFSTR("AXFullScreen")) isEqual:@NO];
}
static BOOL place(AXUIElementRef w,CGRect r) {
    if (closeFrame(frameOf(w),r)) return YES;
    Boolean movable=false,resizable=false;
    if (AXUIElementIsAttributeSettable(w,kAXPositionAttribute,&movable)!=kAXErrorSuccess || !movable ||
        AXUIElementIsAttributeSettable(w,kAXSizeAttribute,&resizable)!=kAXErrorSuccess || !resizable) return NO;
    if (!assign(w,kAXPositionAttribute,kAXValueCGPointType,&r.origin) ||
        !assign(w,kAXSizeAttribute,kAXValueCGSizeType,&r.size)) return NO;
    if (!closeFrame(frameOf(w),r)) assign(w,kAXPositionAttribute,kAXValueCGPointType,&r.origin);
    return placedFrame(frameOf(w),r);
}
static void scan(void) {
    if (!AXIsProcessTrusted()) { if (owner) detach(); return; }
    NSArray *matches=[NSRunningApplication runningApplicationsWithBundleIdentifier:bundle];
    NSRunningApplication *candidate=matches.count==1?matches.firstObject:nil;
    if (!candidate || rejected.terminated) rejected=nil;
    if (!owner && !candidate) return;
    if (owner.terminated || ![owner isEqual:candidate]) {
        detach();
        if (candidate) attach(candidate);
    }
    if (!owner) return;
    maintainDock();
    if (source && !disabledByUser && !CGEventTapIsEnabled(tap) && AXIsProcessTrusted())
        CGEventTapEnable(tap,true);
    if (!moveSupported() || !windowNumber || !state || !app) return;
    NSArray *windows=ax(app,kAXWindowsAttribute);
    if (![windows isKindOfClass:NSArray.class]) { [tracked removeAllObjects]; return; }
    NSMutableSet *listed=[NSMutableSet set];
    BOOL complete=YES;
    NSMutableDictionary *unique=[NSMutableDictionary dictionary];
    for (id obj in windows) {
        AXUIElementRef w=(__bridge AXUIElementRef)obj;
        NSString *key=identity(w);
        NSNumber *wid=numberOf(w);
        if (wid) {
            [listed addObject:wid];
            NSString *observed=key ?: observedMarker(ax(w,kAXTitleAttribute));
            observeListed(wid,observed,seen,waiting,tracked);
        } else complete=NO;
        if (key) unique[key]=unique[key]?NSNull.null:obj;
    }
    invalidateIncompleteScan(tracked,complete);
    NSArray *all=desktops();
    // Check pending transfers even when AX no longer lists the background window.
    for (NSString *key in waiting.allKeys) {
        if (atTarget(seen[key],state[key]) && [waiting[key] integerValue]!=-1) [waiting removeObjectForKey:key];
        else if ([waiting[key] integerValue]>0) {
            waiting[key]=@([waiting[key] integerValue]-1);
            if (![waiting[key] integerValue]) fprintf(stderr,"Space unverified, preserved last saved layout\n");
        }
    }
    NSMutableDictionary *next=state.mutableCopy;
    for (NSString *key in unique) {
        if (unique[key]==NSNull.null) continue;
        AXUIElementRef w=(__bridge AXUIElementRef)unique[key];
        NSNumber *wid=numberOf(w);
        if (!wid) continue;
        [listed addObject:wid];
        observeListed(wid,key,seen,waiting,tracked);
        if (!eligible(w)) continue;
        NSDictionary *now=record(desktop(all,wid),frameOf(w));
        if (!now) continue;
        if (![seen[key] isEqual:wid]) {
            seen[key]=wid;
            [waiting removeObjectForKey:key];
            NSDictionary *saved=state[key];
            if (saved && ![saved isEqual:now]) {
                BOOL sent=restore(wid,saved,^BOOL{
                    return AXIsProcessTrusted() && [identity(w) isEqual:key] && [numberOf(w) isEqual:wid] && eligible(w);
                },^BOOL(CGRect r){ return place(w,r); });
                waiting[key]=@(sent?4:-1);
                if (!sent) fprintf(stderr,"Layout unavailable, preserved last saved layout\n");
            }
        }
        NSString *finalKey=identity(w);
        BOOL valid=finalKey && [wid isEqual:numberOf(w)] && eligible(w);
        // A fallback title can invalidate stale mappings, never grant eligibility.
        NSString *observed=finalKey ?: observedMarker(ax(w,kAXTitleAttribute));
        if (finishObservation(wid,key,observed,valid,seen,waiting,tracked) && !waiting[key])
            next[key]=now;
    }
    if (owner.terminated || !AXIsProcessTrusted()) return;
    for (NSString *key in seen.allKeys) {
        NSNumber *wid=seen[key];
        if (!maySampleBackground(wid,tracked,listed,complete) || waiting[key] || unique[key] || !state[key] ||
            ![next[key] isEqual:state[key]] || [seen allKeysForObject:wid].count!=1) continue;
        NSDictionary *row=backgroundRecord(owner.processIdentifier,wid,state[key],all);
        if (row) next[key]=row;
    }
    if (![next isEqual:state]) {
        if (saveState(path,next)) state=next;
        else fprintf(stderr,"State write failed\n");
    }
}
int main(int argc,const char **argv) {@autoreleasepool{
    umask(077); loadAPIs();
    if (argc==2 && !strcmp(argv[1],"--doctor")) { doctor(); return 0; }
    if (argc!=3 || strcmp(argv[1],"--run")) { fprintf(stderr,"Use --doctor or --run <absolute-state-path>\n"); return 64; }
    // An agent loaded before approval waits without requesting access. A revoked
    // grant detaches the tap on the next scan. The callback checks AX separately.
    path=[NSString stringWithUTF8String:argv[2]];
    struct stat st;
    if (!path.absolutePath || lstat(path.stringByDeletingLastPathComponent.fileSystemRepresentation,&st) ||
        !S_ISDIR(st.st_mode) || st.st_uid!=getuid() || (st.st_mode&077)) return 78;
    state=readState(path);
    if (!state) { fprintf(stderr,"Invalid state, refusing to overwrite\n"); return 78; }
    [NSApplication sharedApplication]; [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    [NSTimer scheduledTimerWithTimeInterval:0.75 repeats:YES block:^(NSTimer *timer){
        (void)timer;
        @autoreleasepool { scan(); }
    }];
    [NSApp run];
    detach();
    return 0;
}}
