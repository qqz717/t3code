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
static void detach(void) {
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
