#import <AppKit/AppKit.h>
#include <node_api.h>
#include <cstring>

@interface AudioDropDestination : NSView
@property(nonatomic) napi_env environment;
@property(nonatomic) napi_ref callback;
@property(nonatomic) NSInteger sequence;
@property(nonatomic, copy) NSArray<NSString *> *paths;
- (void)detach;
@end

@implementation AudioDropDestination
- (BOOL)isFlipped { return YES; }

// AppKit locates registered drag destinations independently of ordinary input.
- (NSView *)hitTest:(NSPoint)point { return nil; }
- (BOOL)wantsPeriodicDraggingUpdates { return YES; }

- (NSArray<NSString *> *)filePaths:(id<NSDraggingInfo>)sender {
  if (!(sender.draggingSourceOperationMask & NSDragOperationCopy)) return nil;
  NSPasteboard *pasteboard = sender.draggingPasteboard;
  NSUInteger count = pasteboard.pasteboardItems.count;
  if (!count || count > 32) return nil;
  NSArray *urls = [pasteboard readObjectsForClasses:@[NSURL.class]
      options:@{ NSPasteboardURLReadingFileURLsOnlyKey: @YES }];
  if (urls.count != count) return nil;
  NSMutableArray<NSString *> *paths = [NSMutableArray arrayWithCapacity:count];
  for (NSURL *url in urls) {
    if (!url.isFileURL || (url.host.length && ![url.host isEqualToString:@"localhost"])) return nil;
    NSString *path = url.filePathURL.path;
    if (!path) return nil;
    [paths addObject:path];
  }
  return paths;
}

- (BOOL)emit:(const char *)phase sender:(id<NSDraggingInfo>)sender paths:(NSArray<NSString *> *)paths {
  napi_env env = self.environment;
  if (!self.callback || !env) return NO;
  NSPoint point = sender ? [self convertPoint:sender.draggingLocation fromView:nil] : NSZeroPoint;
  napi_handle_scope scope;
  if (napi_open_handle_scope(env, &scope) != napi_ok) return NO;
  napi_value callback, receiver, args[4], result;
  napi_get_reference_value(env, self.callback, &callback);
  napi_get_undefined(env, &receiver);
  napi_create_string_utf8(env, phase, NAPI_AUTO_LENGTH, args);
  napi_create_double(env, point.x, args + 1);
  napi_create_double(env, point.y, args + 2);
  if (paths) {
    napi_create_array_with_length(env, paths.count, args + 3);
    for (NSUInteger index = 0; index < paths.count; index++) {
      napi_value path;
      napi_create_string_utf8(env, paths[index].UTF8String, NAPI_AUTO_LENGTH, &path);
      napi_set_element(env, args[3], index, path);
    }
  } else {
    napi_get_undefined(env, args + 3);
  }
  bool allowed = false;
  if (napi_call_function(env, receiver, callback, 4, args, &result) == napi_ok)
    napi_get_value_bool(env, result, &allowed);
  napi_close_handle_scope(env, scope);
  return allowed;
}

- (BOOL)owns:(id<NSDraggingInfo>)sender {
  return self.paths && self.sequence == sender.draggingSequenceNumber;
}

- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
  [self clearGesture];
  self.paths = [self filePaths:sender];
  if (self.paths) {
    self.sequence = sender.draggingSequenceNumber;
    if ([self emit:"enter" sender:sender paths:self.paths]) return NSDragOperationCopy;
  }
  return NSDragOperationNone;
}

- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
  return [self owns:sender] && [self emit:"move" sender:sender paths:nil]
      ? NSDragOperationCopy : NSDragOperationNone;
}

- (BOOL)prepareForDragOperation:(id<NSDraggingInfo>)sender {
  return [self owns:sender] && [self emit:"check" sender:sender paths:nil];
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
  if (![self owns:sender]) return NO;
  if (![[self filePaths:sender] isEqualToArray:self.paths]) {
    [self clearGesture];
    return NO;
  }
  // Clear the AppKit gesture before terminal callbacks so a subsequent exit
  // cannot revoke the single-use released selection that main just issued.
  self.paths = nil;
  return [self emit:"release" sender:sender paths:nil];
}

- (void)clearGesture {
  if (!self.paths) return;
  self.paths = nil;
  [self emit:"leave" sender:nil paths:nil];
}

- (void)draggingExited:(id<NSDraggingInfo>)sender {
  if (!sender || [self owns:sender]) [self clearGesture];
}

- (void)draggingEnded:(id<NSDraggingInfo>)sender {
  if ([self owns:sender]) [self clearGesture];
}

- (void)detach {
  self.paths = nil;
  [self unregisterDraggedTypes];
  [self removeFromSuperview];
  if (self.callback) napi_delete_reference(self.environment, self.callback);
  self.callback = nullptr;
  self.environment = nullptr;
}
@end

static napi_value Detach(napi_env env, napi_callback_info info) {
  void *data = nullptr;
  napi_get_cb_info(env, info, nullptr, nullptr, nullptr, &data);
  [(__bridge AudioDropDestination *)data detach];
  return nullptr;
}

static void Finalize(napi_env, void *data, void *) {
  AudioDropDestination *view = CFBridgingRelease(data);
  [view detach];
}

static napi_value Attach(napi_env env, napi_callback_info info) {
  size_t count = 2, length;
  napi_value args[2];
  void *bytes;
  napi_valuetype callbackType;
  napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  if (count != 2 || !NSThread.isMainThread ||
      napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok ||
      length != sizeof(void *) || napi_typeof(env, args[1], &callbackType) != napi_ok ||
      callbackType != napi_function) {
    napi_throw_type_error(env, nullptr, "Expected an AppKit view handle and a drag callback");
    return nullptr;
  }
  void *pointer;
  memcpy(&pointer, bytes, sizeof(pointer));
  NSView *root = (__bridge NSView *)pointer;
  if (!root.window) {
    napi_throw_error(env, nullptr, "The AppKit view must belong to a window");
    return nullptr;
  }
  AudioDropDestination *view = [[AudioDropDestination alloc] initWithFrame:root.bounds];
  napi_ref callback;
  if (napi_create_reference(env, args[1], 1, &callback) != napi_ok) return nullptr;
  view.environment = env;
  view.callback = callback;
  napi_value detach;
  void *owner = (__bridge_retained void *)view;
  if (napi_create_function(env, "detach", NAPI_AUTO_LENGTH, Detach, owner, &detach) != napi_ok ||
      napi_add_finalizer(env, detach, owner, Finalize, nullptr, nullptr) != napi_ok) {
    Finalize(env, owner, nullptr);
    napi_throw_error(env, nullptr, "Could not register AppKit drag destination");
    return nullptr;
  }
  view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [view registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
  [root addSubview:view positioned:NSWindowAbove relativeTo:nil];
  return detach;
}

NAPI_MODULE_INIT() {
  napi_value function;
  napi_create_function(env, "attach", NAPI_AUTO_LENGTH, Attach, nullptr, &function);
  napi_set_named_property(env, exports, "attach", function);
  return exports;
}
